import { BaseWindow, Menu, WebContentsView, clipboard, type MenuItemConstructorOptions, type WebContents } from 'electron';
import { join } from 'node:path';
import {
  getContainerPartition,
  type DevToolsDock,
  type Tab,
  type TabRuntimeUpdate,
  type WorkspaceState
} from '../domain/workspace';
import { normalizeBounds, type ViewBounds } from './bounds';
import { prepareSleep, restoreSession, type SleepingTab } from './deepSleep';
import type { SleepMarker, SleepStatus } from '../../shared/types';

interface SleepCheck {
  timer?: ReturnType<typeof setTimeout>;
  nextAt?: number;
  lastReason?: string;
}

interface RuntimeTabView {
  ready?: Promise<void>;
  playing?: boolean;
  sleeping?: boolean;
  containerId: string;
  view: WebContentsView;
  loadedUrl: string | null;
  pendingNavigation?: symbol;
  metadataTimer?: ReturnType<typeof setTimeout>;
  metadata?: Pick<TabRuntimeUpdate, 'title' | 'favicon'>;
  lastCommittedHttpStatus: number | null;
  lastCommittedUrl: string | null;
  devToolsWebContents: WebContents | null;
  devToolsShortcutHandler: (event: Electron.Event, input: Electron.Input) => void;
  ignoreNextDevToolsClosedUpdate: boolean;
}

const duplicateViewportZoomEventWindowMs = 20;

interface TabViewManagerOptions {
  prepareContainer?: (workspace: WorkspaceState, id: string) => Promise<void>;
  protectionReason?: (page: WebContents) => string | undefined;
  taskReason?: (containerId: string) => string | undefined;
  onSleepChanged?: (markers: Record<string, SleepMarker>) => void;
  onTabRuntimeUpdate?: (tabId: string, update: TabRuntimeUpdate) => void;
  onOpenUrlInNewTab?: (containerId: string, url: string, openerId?: string) => void;
  onTabClosedByPage?: (tabId: string) => void;
  onContentFocused?: () => void;
  onDevToolsShortcutRequested?: (tabId: string, dock: DevToolsDock) => void;
  onDevToolsClosed?: (tabId: string) => void;
  onViewportZoomRequested?: (tabId: string, direction: 'in' | 'out') => boolean;
}

export class TabViewManager {
  private workspace: WorkspaceState | null = null;
  private contentBounds: ViewBounds | null = null;
  private readonly views = new Map<string, RuntimeTabView>();
  private readonly sleepingTabs = new Map<string, SleepingTab>();
  private readonly idleTimers = new Map<string, SleepCheck>();
  private readonly sleepMarkers = new Map<string, SleepMarker>();
  private lastViewportZoomRequest: { tabId: string; direction: 'in' | 'out'; at: number } | null = null;

  constructor(
    private readonly window: BaseWindow,
    private readonly options: TabViewManagerOptions = {}
  ) {}

  setWorkspace(workspace: WorkspaceState): void {
    if (this.workspace?.ui.deepSleepMinutes !== workspace.ui.deepSleepMinutes) {
      for (const id of this.idleTimers.keys()) this.cancelSleep(id);
      if (!workspace.ui.deepSleepMinutes) {
        for (const [id, marker] of this.sleepMarkers) {
          if (marker.state === 'light') this.resumeViews(id);
        }
      }
    }
    this.workspace = workspace;
    this.removeClosedTabViews(workspace);
    this.syncActiveTab();
  }

  setContentBounds(bounds: ViewBounds): void {
    this.contentBounds = normalizeBounds(bounds);
    this.syncActiveTab();
  }

  setShellOverlayActive(active: boolean): void {
    void active;
  }

  bringActiveViewToFront(): void {
    const runtime = this.getActiveRuntime();
    if (!runtime) {
      return;
    }
    if (this.window.contentView.children.at(-1) !== runtime.view) {
      this.window.contentView.addChildView(runtime.view);
    }
  }

  destroyContainerViews(containerId: string): void {
    this.cancelSleep(containerId);
    this.markSleep(containerId);
    if (!this.workspace) {
      return;
    }
    const containerTabIds = new Set(this.workspace.tabs.filter((tab) => tab.containerId === containerId).map((tab) => tab.id));
    for (const tabId of containerTabIds) {
      this.sleepingTabs.delete(tabId);
      const runtime = this.views.get(tabId);
      if (runtime) {
        this.destroyTabView(tabId, runtime);
      }
    }
  }

  getSleepMarkers(): Record<string, SleepMarker> {
    return Object.fromEntries(this.sleepMarkers);
  }

  private markSleep(id: string, state?: SleepMarker['state']): void {
    if (this.sleepMarkers.get(id)?.state === state) return;
    if (state) this.sleepMarkers.set(id, { state, since: Date.now() });
    else this.sleepMarkers.delete(id);
    this.options.onSleepChanged?.(this.getSleepMarkers());
  }

  private containerViews(id: string) {
    return [...this.views].filter(([, item]) => item.containerId === id);
  }

  private sleepBlocker(id: string, tabs: [string, RuntimeTabView][]): string | undefined {
    if (this.workspace?.activeContainerId === id) return '正在前台使用，请先切换到其他容器';
    if (this.workspace?.ui.keepAwakeContainerIds.includes(id)) return '已开启「保持运行」';
    if (!tabs.length) return '尚未加载网页，无需休眠';
    if (this.workspace?.globalRefresh?.running) return '正在全局刷新';
    const task = this.options.taskReason?.(id);
    if (task) return task;
    for (const [tabId, item] of tabs) {
      const page = item.view.webContents;
      if (this.views.get(tabId) !== item || page.isDestroyed()) return '标签页已发生变化';
      if (item.pendingNavigation || page.isLoading() ||
          page.getURL() !== this.workspace?.tabs.find(tab => tab.id === tabId)?.url) return '网页正在加载或跳转';
      if (item.playing || page.isCurrentlyAudible()) return '正在播放音视频';
      if (page.isDevToolsOpened()) return '开发者工具已打开';
      if (page.isBeingCaptured()) return '页面正在被捕获';
      const protection = this.options.protectionReason?.(page);
      if (protection) return protection;
    }
  }

  sleepStatus(id: string): SleepStatus {
    const marker = this.sleepMarkers.get(id);
    if (marker) return { ...marker, reason: marker.state === 'deep' ? '已释放网页内存' : '存在未保存内容，仅暂停绘制' };
    const tabs = this.containerViews(id);
    if (!tabs.length) return { state: 'unloaded', reason: '尚未加载网页，无需休眠' };
    const check = this.idleTimers.get(id);
    if (check && !check.timer) return { state: 'checking', reason: '正在检查任务和网页数据' };
    const reason = this.sleepBlocker(id, tabs) || (!this.workspace?.ui.deepSleepMinutes ? '全局自动休眠已关闭' :
      check?.lastReason ? '上次检查：' + check.lastReason : '后台闲置时间尚未达到设定值');
    return { state: 'awake', reason, nextAt: check?.nextAt };
  }

  wakeContainer(id: string): void {
    const tab = this.workspace?.tabs.find(item => item.containerId === id && item.id === this.workspace?.activeTabByContainer[id]);
    if (!tab) throw new Error('找不到容器标签页');
    this.cancelSleep(id);
    this.resumeViews(id);
    const runtime = this.ensureView(tab);
    if (runtime.loadedUrl === null) this.loadTabUrl(tab, runtime);
    this.syncActiveTab();
  }

  private resumeViews(id: string): void {
    this.markSleep(id);
    for (const [, item] of this.containerViews(id)) {
      if (item.sleeping) this.window.contentView.addChildView(item.view);
      item.sleeping = false;
    }
  }

  private cancelSleep(id: string): void {
    clearTimeout(this.idleTimers.get(id)?.timer);
    this.idleTimers.delete(id);
  }

  private scheduleSleep(id: string, delay: number, lastReason?: string): void {
    const check: SleepCheck = { nextAt: Date.now() + delay, lastReason };
    check.timer = setTimeout(() => void this.sleepContainer(id), delay);
    this.idleTimers.set(id, check);
  }

  async sleepContainer(id: string): Promise<SleepStatus> {
    const existing = this.idleTimers.get(id);
    const tabs = this.containerViews(id);
    if (!tabs.length) this.cancelSleep(id);
    if ((existing && !existing.timer) || !tabs.length) return this.sleepStatus(id);
    this.cancelSleep(id);
    // The same token guards automatic and manual checks across asynchronous storage operations.
    const check: SleepCheck = {};
    this.idleTimers.set(id, check);
    const blocker = () => this.sleepBlocker(id, tabs) ||
      (tabs.length !== this.containerViews(id).length ? '标签页已发生变化' : undefined);
    const stillIdle = () => this.idleTimers.get(id) === check && !blocker();
    let reason = blocker();
    try {
      if (!reason) {
        const result = await prepareSleep(tabs.map(([, item]) => item.view.webContents), stillIdle);
        if (this.idleTimers.get(id) !== check) return this.sleepStatus(id);
        reason = blocker();
        if (!reason && Array.isArray(result)) {
          this.cancelSleep(id);
          tabs.forEach(([tabId, item], index) => {
            this.sleepingTabs.set(tabId, result[index]);
            this.destroyTabView(tabId, item);
          });
          this.markSleep(id, 'deep');
        } else if (!reason && result === 'draft') {
          for (const [, item] of tabs) {
            if (!item.sleeping) this.window.contentView.removeChildView(item.view);
            item.sleeping = true;
          }
          this.markSleep(id, 'light');
        } else if (!reason) {
          reason = typeof result === 'string' ? result : '检查期间页面状态发生变化';
        }
      }
    } catch {
      reason = '无法安全保存网页数据，已保留页面';
    } finally {
      if (this.idleTimers.get(id) === check) {
        this.cancelSleep(id);
        const ui = this.workspace?.ui;
        if (ui?.deepSleepMinutes && this.workspace?.activeContainerId !== id && !ui.keepAwakeContainerIds.includes(id)) {
          // An early manual attempt must not shorten the configured idle period.
          const remaining = (existing?.nextAt ?? 0) - Date.now();
          this.scheduleSleep(id, remaining > 0 ? remaining : Math.min(this.sleepDelay(), 60_000), reason);
        }
      }
    }
    const status = this.sleepStatus(id);
    return reason && status.state === 'awake' ? { ...status, reason } : status;
  }

  private sleepDelay(): number {
    const test = process.env.MB_E2E === '1' && process.env.MB_IDLE_TEST_MS === '1000';
    return test ? 1000 : this.workspace!.ui.deepSleepMinutes * 60_000;
  }

  private updateIdleState(runtime: RuntimeTabView, foreground: boolean): void {
    const id = runtime.containerId;
    const ui = this.workspace!.ui;
    const check = this.idleTimers.get(id);
    if (foreground || ui.keepAwakeContainerIds.includes(id)) {
      this.cancelSleep(id);
      if (runtime.sleeping) this.resumeViews(id);
    } else if (ui.deepSleepMinutes && !check) {
      this.scheduleSleep(id, this.sleepDelay());
    }
  }

  private syncActiveTab(): void {
    const activeTab = this.getActiveTab();
    if (!activeTab || !this.contentBounds) {
      return;
    }

    const runtime = this.ensureView(activeTab);
    const hiddenBounds = { x: 0, y: 0, width: 1, height: 1 };
    for (const [tabId, item] of this.views.entries()) {
      const shouldKeepSized = tabId === activeTab.id || item.view.webContents.isDevToolsOpened();
      const bounds = shouldKeepSized ? this.contentBounds : hiddenBounds;
      const current = item.view.getBounds();
      if (bounds.x !== current.x || bounds.y !== current.y || bounds.width !== current.width || bounds.height !== current.height) {
        item.view.setBounds(bounds);
      }
      this.updateIdleState(item, item.containerId === activeTab.containerId);
    }

    if (runtime.loadedUrl !== activeTab.url) {
      this.loadTabUrl(activeTab, runtime);
    }

    this.syncActiveDevTools();
  }

  dispose(): void {
    this.workspace = null;
    for (const id of this.idleTimers.keys()) this.cancelSleep(id);
    this.sleepingTabs.clear();
    this.sleepMarkers.clear();
    for (const runtime of this.views.values()) {
      clearTimeout(runtime.metadataTimer);
      this.detachDevToolsShortcutHandler(runtime);
      if (!runtime.view.webContents.isDestroyed()) {
        runtime.view.webContents.close({ waitForBeforeUnload: false });
      }
    }
    this.views.clear();
  }

  private loadTabUrl(tab: Tab, runtime: RuntimeTabView): void {
    const request = Symbol();
    runtime.pendingNavigation = request;
    runtime.loadedUrl = tab.url;
    const contents = runtime.view.webContents;
    const finish = (success: boolean): void => {
      if (runtime.pendingNavigation !== request || this.views.get(tab.id) !== runtime) return;
      runtime.pendingNavigation = undefined;
      const url = contents.getURL() || tab.url;
      runtime.loadedUrl = url;
      this.emitRuntimeUpdate(tab.id, {
        url,
        title: contents.getTitle() || tab.title,
        isLoading: contents.isLoading(),
        navigation: getNavigationState(runtime.view),
        visitSucceeded: success && isSuccessfulVisitNavigation(url, runtime.lastCommittedHttpStatus)
      });
    };
    const navigate = () => {
      if (runtime.pendingNavigation !== request || this.views.get(tab.id) !== runtime) return;
      runtime.ready = undefined;
      const snapshot = this.sleepingTabs.get(tab.id);
      this.sleepingTabs.delete(tab.id);
      const navigation = snapshot && snapshot.history.entries[snapshot.history.index]?.url === tab.url
        ? contents.navigationHistory.restore(snapshot.history)
        : contents.loadURL(tab.url);
      void navigation.then(() => finish(true), () => finish(false));
    };
    if (runtime.ready) void runtime.ready.then(navigate, () => finish(false));
    else navigate();
  }

  reloadActive(): boolean {
    const runtime = this.getActiveRuntime();
    if (!runtime) {
      return false;
    }
    runtime.view.webContents.reload();
    return true;
  }

  stopActive(): boolean {
    const runtime = this.getActiveRuntime();
    if (!runtime) {
      return false;
    }
    runtime.view.webContents.stop();
    return true;
  }

  navigateBackActive(): boolean {
    const runtime = this.getActiveRuntime();
    const history = runtime?.view.webContents.navigationHistory;
    if (!history?.canGoBack()) {
      return false;
    }
    history.goBack();
    return true;
  }

  navigateForwardActive(): boolean {
    const runtime = this.getActiveRuntime();
    const history = runtime?.view.webContents.navigationHistory;
    if (!history?.canGoForward()) {
      return false;
    }
    history.goForward();
    return true;
  }

  openDevToolsActive(dock: DevToolsDock): boolean {
    const runtime = this.getActiveRuntime();
    if (!runtime) {
      return false;
    }
    const webContents = runtime.view.webContents;
    if (webContents.isDevToolsOpened()) {
      runtime.ignoreNextDevToolsClosedUpdate = true;
      webContents.closeDevTools();
      this.detachDevToolsShortcutHandler(runtime);
    }
    webContents.openDevTools({ mode: mapDevToolsDock(dock), activate: true });
    this.attachDevToolsShortcutHandler(runtime);
    return true;
  }

  closeDevToolsActive(): boolean {
    const runtime = this.getActiveRuntime();
    if (!runtime) {
      return false;
    }
    const webContents = runtime.view.webContents;
    if (webContents.isDevToolsOpened()) {
      webContents.closeDevTools();
      this.detachDevToolsShortcutHandler(runtime);
    }
    return true;
  }

  toggleDevToolsActive(dock: DevToolsDock): boolean {
    const runtime = this.getActiveRuntime();
    if (!runtime) {
      return false;
    }
    const webContents = runtime.view.webContents;
    if (webContents.isDevToolsOpened()) {
      webContents.closeDevTools();
      this.detachDevToolsShortcutHandler(runtime);
      return true;
    }
    webContents.openDevTools({ mode: mapDevToolsDock(dock), activate: true });
    this.attachDevToolsShortcutHandler(runtime);
    return true;
  }

  getTabIdForWebContentsId(webContentsId: number): string | null {
    for (const [tabId, runtime] of this.views.entries()) {
      if (runtime.view.webContents.id === webContentsId) {
        return tabId;
      }
    }
    return null;
  }

  refreshTabs(tabs: Tab[], stopLoading = true): Array<{ tab: Tab; result: { ok: true } | { ok: false; reason: string } }> {
    const results: Array<{ tab: Tab; result: { ok: true } | { ok: false; reason: string } }> = [];

    for (const tab of tabs) {
      results.push(this.refreshTab(tab, stopLoading));
    }

    this.syncActiveTab();
    return results;
  }

  refreshTab(tab: Tab, stopLoading = true): { tab: Tab; result: { ok: true } | { ok: false; reason: string } } {
    try {
      const runtime = this.ensureView(tab);
      if (stopLoading && runtime.view.webContents.isLoading()) {
        runtime.view.webContents.stop();
      }
      if (runtime.loadedUrl === null) {
        this.loadTabUrl(tab, runtime);
      } else {
        runtime.view.webContents.reload();
      }
      return { tab, result: { ok: true } };
    } catch (error) {
      return { tab, result: { ok: false, reason: error instanceof Error ? error.message : String(error) } };
    }
  }

  sendCtrlWheelZoomActive(direction: 'in' | 'out'): boolean {
    const activeTab = this.getActiveTab();
    const runtime = activeTab ? this.views.get(activeTab.id) : null;
    if (!activeTab || !runtime) {
      return false;
    }
    this.window.focus();
    runtime.view.webContents.focus();
    return this.requestViewportZoom(activeTab.id, direction, runtime.view.webContents);
  }

  sendF12Active(): boolean {
    const runtime = this.getActiveRuntime();
    if (!runtime) {
      return false;
    }
    this.window.focus();
    runtime.view.webContents.focus();
    runtime.view.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'F12' });
    runtime.view.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'F12' });
    return true;
  }

  sendF12ActiveDevTools(): boolean {
    const runtime = this.getActiveRuntime();
    if (!runtime || !runtime.view.webContents.isDevToolsOpened()) {
      return false;
    }
    this.attachDevToolsShortcutHandler(runtime);
    const devToolsWebContents = runtime.devToolsWebContents ?? runtime.view.webContents.devToolsWebContents;
    if (!devToolsWebContents) {
      return false;
    }
    this.window.focus();
    devToolsWebContents.focus();
    devToolsWebContents.sendInputEvent({ type: 'keyDown', keyCode: 'F12' });
    devToolsWebContents.sendInputEvent({ type: 'keyUp', keyCode: 'F12' });
    return true;
  }

  private getActiveTab(): Tab | null {
    if (!this.workspace?.activeContainerId) {
      return null;
    }
    const activeTabId = this.workspace.activeTabByContainer[this.workspace.activeContainerId];
    return this.workspace.tabs.find((tab) => tab.id === activeTabId) ?? null;
  }

  private getActiveRuntime(): RuntimeTabView | null {
    const activeTab = this.getActiveTab();
    if (!activeTab) {
      return null;
    }
    return this.views.get(activeTab.id) ?? null;
  }

  private syncActiveDevTools(): void {
    const activeTab = this.getActiveTab();
    const runtime = this.getActiveRuntime();
    if (!activeTab || !runtime) {
      return;
    }
    const webContents = runtime.view.webContents;
    if (!activeTab.devTools.open) {
      if (webContents.isDevToolsOpened()) {
        webContents.closeDevTools();
        this.detachDevToolsShortcutHandler(runtime);
      }
      return;
    }
    if (webContents.isDevToolsOpened()) {
      this.attachDevToolsShortcutHandler(runtime);
      return;
    }
    webContents.openDevTools({ mode: mapDevToolsDock(activeTab.devTools.dock), activate: true });
    this.attachDevToolsShortcutHandler(runtime);
  }

  private ensureView(tab: Tab): RuntimeTabView {
    const existing = this.views.get(tab.id);
    if (existing) {
      return existing;
    }

    const snapshot = this.sleepingTabs.get(tab.id);
    this.markSleep(tab.containerId);
    const ready = this.options.prepareContainer?.(this.workspace!, tab.containerId);
    const view = new WebContentsView({
      webPreferences: {
        additionalArguments: snapshot?.storage.length ? ['--mb-restore-session'] : [],
        partition: getContainerPartition(tab.containerId),
        preload: join(__dirname, '../preload/content.cjs'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true
      }
    });
    if (snapshot?.storage.length) restoreSession(view.webContents, snapshot);
    view.setBounds({ x: 0, y: 0, width: 1, height: 1 });
    const devToolsShortcutHandler = (event: Electron.Event, input: Electron.Input) => {
      this.handleDevToolsShortcut(tab.id, event, input);
    };
    const runtime: RuntimeTabView = {
      ready,
      containerId: tab.containerId,
      view,
      loadedUrl: null,
      lastCommittedHttpStatus: null,
      lastCommittedUrl: null,
      devToolsWebContents: null,
      devToolsShortcutHandler,
      ignoreNextDevToolsClosedUpdate: false
    };
    view.webContents.setWindowOpenHandler(({ url }) => {
      this.options.onOpenUrlInNewTab?.(tab.containerId, url, tab.id);
      return { action: 'deny' };
    });
    view.webContents.on('focus', () => {
      if (this.getActiveRuntime() === runtime) this.options.onContentFocused?.();
    });
    view.webContents.on('destroyed', () => {
      clearTimeout(runtime.metadataTimer);
      if (!this.workspace || this.views.get(tab.id) !== runtime) return;
      this.views.delete(tab.id);
      this.detachDevToolsShortcutHandler(runtime);
      if (!runtime.sleeping) this.window.contentView.removeChildView(view);
      this.options.onTabClosedByPage?.(tab.id);
    });
    view.webContents.on('before-input-event', devToolsShortcutHandler);
    view.webContents.on('media-started-playing', () => { runtime.playing = true; });
    view.webContents.on('media-paused', () => { runtime.playing = false; });
    view.webContents.on('devtools-opened', () => {
      this.attachDevToolsShortcutHandler(runtime);
    });
    view.webContents.on('devtools-closed', () => {
      this.detachDevToolsShortcutHandler(runtime);
      if (!this.workspace || runtime.ignoreNextDevToolsClosedUpdate) {
        runtime.ignoreNextDevToolsClosedUpdate = false;
        return;
      }
      this.options.onDevToolsClosed?.(tab.id);
    });
    view.webContents.on('preload-error', (_event, preloadPath, error) => {
      this.emitRuntimeUpdate(tab.id, {
        lastError: `Preload failed: ${preloadPath}: ${error.message}`
      });
    });
    view.webContents.on('context-menu', (_event, params) => {
      this.showContextMenu(tab.id, params, view.webContents);
    });
    view.webContents.on('zoom-changed', (event, direction) => {
      event.preventDefault();
      this.requestViewportZoom(tab.id, direction, view.webContents);
    });
    view.webContents.on('input-event', (event, inputEvent) => {
      const direction = getCtrlWheelZoomDirection(inputEvent);
      if (!direction) {
        return;
      }
      event.preventDefault();
      this.requestViewportZoom(tab.id, direction, view.webContents);
    });
    view.webContents.on('did-start-loading', () => {
      runtime.lastCommittedHttpStatus = null;
      this.emitRuntimeUpdate(tab.id, { isLoading: true, lastError: null });
    });
    view.webContents.on('did-stop-loading', () => {
      if (runtime.pendingNavigation) return;
      this.emitRuntimeUpdate(tab.id, {
        url: view.webContents.getURL(),
        title: view.webContents.getTitle() || tab.title,
        isLoading: false,
        navigation: getNavigationState(view)
      });
    });
    view.webContents.on('did-finish-load', () => {
      if (runtime.pendingNavigation) return;
      const url = view.webContents.getURL();
      const status = runtime.lastCommittedUrl === url ? runtime.lastCommittedHttpStatus : null;
      this.emitRuntimeUpdate(tab.id, {
        url,
        title: view.webContents.getTitle() || tab.title,
        lastError: null,
        visitSucceeded: isSuccessfulVisitNavigation(url, status)
      });
    });
    view.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
      if (isMainFrame === false) {
        return;
      }
      const wasAborted = errorCode === -3;
      this.emitRuntimeUpdate(tab.id, {
        isLoading: false,
        navigation: getNavigationState(view),
        lastError: wasAborted ? null : formatLoadFailure(errorCode, errorDescription, validatedURL)
      });
    });
    view.webContents.on('did-navigate', (_event, url, httpResponseCode) => {
      runtime.playing = false;
      runtime.lastCommittedHttpStatus = httpResponseCode;
      runtime.lastCommittedUrl = url;
      if (runtime.pendingNavigation) return;
      runtime.loadedUrl = url;
      this.emitRuntimeUpdate(tab.id, { url, navigation: getNavigationState(view) });
    });
    view.webContents.on('did-navigate-in-page', (_event, url, isMainFrame) => {
      if (isMainFrame === false || runtime.pendingNavigation) return;
      runtime.loadedUrl = url;
      this.emitRuntimeUpdate(tab.id, { url, navigation: getNavigationState(view) });
    });
    const queueMetadata = (update: Pick<TabRuntimeUpdate, 'title' | 'favicon'>) => {
      runtime.metadata = { ...runtime.metadata, ...update };
      if (runtime.metadataTimer) return;
      runtime.metadataTimer = setTimeout(() => {
        runtime.metadataTimer = undefined;
        if (this.views.get(tab.id) === runtime && runtime.metadata) this.emitRuntimeUpdate(tab.id, {});
      }, 50);
    };
    view.webContents.on('page-title-updated', (_event, title) => queueMetadata({ title }));
    view.webContents.on('page-favicon-updated', (_event, favicons) => queueMetadata({ favicon: favicons[0] ?? null }));
    this.window.contentView.addChildView(view);

    this.views.set(tab.id, runtime);
    return runtime;
  }

  private removeClosedTabViews(workspace: WorkspaceState): void {
    const liveTabIds = new Set(workspace.tabs.map((tab) => tab.id));
    for (const id of this.sleepingTabs.keys()) {
      if (!liveTabIds.has(id)) this.sleepingTabs.delete(id);
    }
    for (const [tabId, item] of this.views.entries()) {
      if (!liveTabIds.has(tabId)) {
        this.destroyTabView(tabId, item);
      }
    }
  }

  private destroyTabView(tabId: string, runtime: RuntimeTabView): void {
    clearTimeout(runtime.metadataTimer);
    this.views.delete(tabId);
    this.detachDevToolsShortcutHandler(runtime);
    if (runtime.view.webContents.isDevToolsOpened()) {
      runtime.view.webContents.closeDevTools();
    }
    if (!runtime.sleeping) this.window.contentView.removeChildView(runtime.view);
    runtime.view.webContents.close({ waitForBeforeUnload: false });
  }

  private emitRuntimeUpdate(tabId: string, update: TabRuntimeUpdate): void {
    const runtime = this.views.get(tabId);
    if (!this.workspace || !runtime) return;
    if (runtime.metadata) {
      clearTimeout(runtime.metadataTimer);
      runtime.metadataTimer = undefined;
      update = { ...runtime.metadata, ...update };
      runtime.metadata = undefined;
    }
    this.options.onTabRuntimeUpdate?.(tabId, update);
  }

  private attachDevToolsShortcutHandler(runtime: RuntimeTabView): void {
    const devToolsWebContents = runtime.view.webContents.devToolsWebContents;
    if (!devToolsWebContents || runtime.devToolsWebContents === devToolsWebContents) {
      return;
    }
    this.detachDevToolsShortcutHandler(runtime);
    runtime.devToolsWebContents = devToolsWebContents;
    devToolsWebContents.on('before-input-event', runtime.devToolsShortcutHandler);
  }

  private detachDevToolsShortcutHandler(runtime: RuntimeTabView): void {
    if (!runtime.devToolsWebContents) {
      return;
    }
    runtime.devToolsWebContents.off('before-input-event', runtime.devToolsShortcutHandler);
    runtime.devToolsWebContents = null;
  }

  private handleDevToolsShortcut(tabId: string, event: Electron.Event, input: Electron.Input): void {
    if (input.type !== 'keyDown' || (input.key !== 'F12' && input.code !== 'F12')) {
      return;
    }
    event.preventDefault();
    this.options.onDevToolsShortcutRequested?.(tabId, 'right');
  }

  private showContextMenu(tabId: string, params: Electron.ContextMenuParams, webContents: WebContents): void {
    const tab = this.workspace?.tabs.find((item) => item.id === tabId);
    if (!tab) {
      return;
    }

    const template = this.createContextMenuTemplate(tab, params, webContents);
    if (template.length === 0) {
      return;
    }
    Menu.buildFromTemplate(template).popup({
      window: this.window,
      frame: params.frame ?? undefined,
      sourceType: params.menuSourceType
    });
  }

  private createContextMenuTemplate(
    tab: Tab,
    params: Electron.ContextMenuParams,
    webContents: WebContents
  ): MenuItemConstructorOptions[] {
    const template: MenuItemConstructorOptions[] = [];
    const linkURL = normalizeContextMenuUrl(params.linkURL);
    const srcURL = normalizeContextMenuUrl(params.srcURL);
    const selectedText = params.selectionText.trim();

    if (linkURL) {
      template.push(
        {
          label: '在当前容器新标签打开',
          click: () => this.options.onOpenUrlInNewTab?.(tab.containerId, linkURL)
        },
        {
          label: '在指定容器打开',
          submenu: this.createOpenInContainerSubmenu(linkURL)
        },
        {
          label: '复制链接',
          click: () => clipboard.writeText(linkURL)
        },
        { type: 'separator' }
      );
    }

    if (srcURL && srcURL !== linkURL) {
      template.push({
        label: params.mediaType === 'image' ? '复制图片地址' : '复制媒体地址',
        click: () => clipboard.writeText(srcURL)
      });
      template.push({ type: 'separator' });
    }

    if (params.isEditable) {
      template.push(
        { label: '剪切', enabled: params.editFlags.canCut, click: () => webContents.cut() },
        { label: '复制', enabled: params.editFlags.canCopy, click: () => webContents.copy() },
        { label: '粘贴', enabled: params.editFlags.canPaste, click: () => webContents.paste() },
        { label: '全选', enabled: params.editFlags.canSelectAll, click: () => webContents.selectAll() },
        { type: 'separator' }
      );
    } else if (selectedText) {
      template.push(
        { label: '复制', click: () => webContents.copy() },
        { type: 'separator' }
      );
    }

    template.push(
      { label: '后退', enabled: webContents.navigationHistory.canGoBack(), click: () => webContents.navigationHistory.goBack() },
      {
        label: '前进',
        enabled: webContents.navigationHistory.canGoForward(),
        click: () => webContents.navigationHistory.goForward()
      },
      { label: '刷新', click: () => webContents.reload() }
    );

    if (!params.isEditable) {
      template.push({ type: 'separator' }, { label: '全选', click: () => webContents.selectAll() });
    }

    template.push({ type: 'separator' }, { label: '检查元素', click: () => webContents.inspectElement(params.x, params.y) });

    return compactSeparators(template);
  }

  private createOpenInContainerSubmenu(url: string): MenuItemConstructorOptions[] {
    if (!this.workspace) {
      return [];
    }
    const groups = [...this.workspace.groups].sort((first, second) => first.order - second.order);
    const containers = [...this.workspace.containers].sort((first, second) => first.order - second.order);
    const submenu: MenuItemConstructorOptions[] = [];

    for (const group of groups) {
      const groupContainers = containers.filter((container) => container.groupId === group.id);
      if (groupContainers.length === 0) {
        continue;
      }
      if (submenu.length > 0) {
        submenu.push({ type: 'separator' });
      }
      submenu.push({ label: group.name, enabled: false });
      for (const container of groupContainers) {
        submenu.push({
          label: container.name,
          click: () => this.options.onOpenUrlInNewTab?.(container.id, url)
        });
      }
    }

    return submenu;
  }

  private requestViewportZoom(tabId: string, direction: 'in' | 'out', webContents: RuntimeTabView['view']['webContents']): boolean {
    webContents.setZoomFactor(1);
    const now = Date.now();
    const last = this.lastViewportZoomRequest;
    if (
      last &&
      last.tabId === tabId &&
      last.direction === direction &&
      now - last.at < duplicateViewportZoomEventWindowMs
    ) {
      return true;
    }
    this.lastViewportZoomRequest = { tabId, direction, at: now };
    return this.options.onViewportZoomRequested?.(tabId, direction) ?? false;
  }
}

function mapDevToolsDock(dock: DevToolsDock): 'bottom' | 'right' | 'detach' {
  if (dock === 'window') {
    return 'detach';
  }
  return dock;
}

function getNavigationState(runtime: RuntimeTabView['view']) {
  const history = runtime.webContents.navigationHistory;
  return {
    canNavigateBack: history.canGoBack(),
    canNavigateForward: history.canGoForward()
  };
}

function getCtrlWheelZoomDirection(inputEvent: Electron.InputEvent): 'in' | 'out' | null {
  if (inputEvent.type !== 'mouseWheel') {
    return null;
  }
  if (!inputEvent.modifiers?.some((modifier) => modifier === 'control' || modifier === 'ctrl')) {
    return null;
  }

  const wheelEvent = inputEvent as Electron.MouseWheelInputEvent;
  const verticalDelta = typeof wheelEvent.deltaY === 'number' && wheelEvent.deltaY !== 0 ? wheelEvent.deltaY : wheelEvent.wheelTicksY ?? 0;
  if (verticalDelta === 0) {
    return null;
  }
  return verticalDelta < 0 ? 'in' : 'out';
}

function isSuccessfulVisitNavigation(url: string, httpResponseCode: number | null): boolean {
  if (/^https?:\/\//i.test(url)) {
    return typeof httpResponseCode === 'number' && httpResponseCode >= 200 && httpResponseCode < 400;
  }
  return true;
}

function formatLoadFailure(errorCode: unknown, errorDescription: unknown, validatedURL: unknown): string {
  const description = typeof errorDescription === 'string' && errorDescription.trim() ? errorDescription.trim() : 'Load failed';
  const code = typeof errorCode === 'number' ? ` (${errorCode})` : '';
  const url = typeof validatedURL === 'string' && validatedURL.trim() ? `: ${validatedURL.trim()}` : '';
  return `${description}${code}${url}`;
}

function normalizeContextMenuUrl(url: string): string {
  return url.trim();
}

function compactSeparators(template: MenuItemConstructorOptions[]): MenuItemConstructorOptions[] {
  const compacted: MenuItemConstructorOptions[] = [];
  for (const item of template) {
    if (item.type === 'separator' && (compacted.length === 0 || compacted.at(-1)?.type === 'separator')) {
      continue;
    }
    compacted.push(item);
  }
  while (compacted.at(-1)?.type === 'separator') {
    compacted.pop();
  }
  return compacted;
}
