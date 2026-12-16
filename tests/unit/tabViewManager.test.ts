import { describe, expect, it, vi } from 'vitest';

const electronMock = vi.hoisted(() => {
  class FakeWebContents {
    readonly events = new Map<string, (...args: unknown[]) => void>();
    devToolsWebContents: FakeWebContents | null = null;
    devToolsOpened = false;
    closed = false;
    closeDevToolsCalls = 0;
    closeOptions: unknown[] = [];
    loadedUrls: string[] = [];

    navigationHistory = {
      canGoBack: () => false,
      canGoForward: () => false,
      goBack: vi.fn(),
      goForward: vi.fn()
    };

    setWindowOpenHandler = vi.fn();

    on(event: string, handler: (...args: unknown[]) => void): void {
      this.events.set(event, handler);
    }

    off(event: string, handler: (...args: unknown[]) => void): void {
      if (this.events.get(event) === handler) {
        this.events.delete(event);
      }
    }

    loadURL(url: string): Promise<void> {
      this.loadedUrls.push(url);
      return Promise.resolve();
    }

    isLoading(): boolean {
      return false;
    }

    stop = vi.fn();
    isDestroyed = () => this.closed;
    isCurrentlyAudible = () => false;
    isBeingCaptured = () => false;
    reload = vi.fn();
    cut = vi.fn();
    copy = vi.fn();
    paste = vi.fn();
    selectAll = vi.fn();
    inspectElement = vi.fn();

    isDevToolsOpened(): boolean {
      return this.devToolsOpened;
    }

    closeDevTools(): void {
      this.closeDevToolsCalls += 1;
      this.devToolsOpened = false;
      this.events.get('devtools-closed')?.();
    }

    openDevTools(): void {
      this.devToolsOpened = true;
      this.devToolsWebContents ??= new FakeWebContents();
      this.events.get('devtools-opened')?.();
    }

    close(options?: unknown): void {
      this.closed = true;
      this.closeOptions.push(options);
    }

    getURL(): string {
      return this.loadedUrls.at(-1) ?? 'about:blank';
    }

    getTitle(): string {
      return 'Fake Page';
    }
  }

  class FakeWebContentsView {
    readonly webContents = new FakeWebContents();
    readonly webPreferences: { partition?: string };
    bounds: unknown[] = [];

    constructor(options: { webPreferences?: { partition?: string } } = {}) {
      this.webPreferences = options.webPreferences ?? {};
      createdViews.push(this);
    }

    setBounds(bounds: unknown): void {
      this.bounds.push(bounds);
    }

    getBounds(): unknown {
      return this.bounds.at(-1) ?? { x: 0, y: 0, width: 1, height: 1 };
    }
  }

  const createdViews: FakeWebContentsView[] = [];
  const popupCalls: unknown[] = [];
  const clipboard = {
    writeText: vi.fn()
  };
  const Menu = {
    buildFromTemplate: vi.fn((template: unknown[]) => ({
      template,
      popup: vi.fn((options?: unknown) => popupCalls.push({ template, options }))
    }))
  };

  return { FakeWebContentsView, Menu, clipboard, createdViews, popupCalls };
});

vi.mock('electron', () => ({
  BaseWindow: class {},
  WebContentsView: electronMock.FakeWebContentsView,
  Menu: electronMock.Menu,
  clipboard: electronMock.clipboard
}));

import { TabViewManager } from '../../src/main/browser/TabViewManager';
import * as sleep from '../../src/main/browser/deepSleep';
import {
  activateContainer,
  activateTab,
  createContainer,
  createDefaultWorkspace,
  createTab,
  updateTabDevTools
} from '../../src/main/domain/workspace';

describe('TabViewManager', () => {
  it('holds the first request until the container is ready and skips stale or closed pages', async () => {
    electronMock.createdViews.length = 0;
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    const prepare = vi.fn(() => pending);
    const manager = new TabViewManager(createFakeWindow() as never, { prepareContainer: prepare });
    const workspace = createDefaultWorkspace();
    manager.setContentBounds({ x: 0, y: 0, width: 800, height: 600 });
    manager.setWorkspace(workspace);
    const next = { ...workspace, tabs: [{ ...workspace.tabs[0], url: 'https://fixture.local/new' }] };
    manager.setWorkspace(next);
    const view = electronMock.createdViews[0];
    expect(prepare).toHaveBeenCalledTimes(1);
    expect(view.webContents.loadedUrls).toEqual([]);
    const extra = createContainer(next, { groupId: 'g_work', name: 'Temporary', color: '#178EA6' });
    manager.setWorkspace(extra);
    manager.setWorkspace(next);
    release();
    await pending;
    expect(view.webContents.loadedUrls).toEqual(['https://fixture.local/new']);
    expect(electronMock.createdViews[1].webContents.loadedUrls).toEqual([]);
    manager.dispose();
  });

  it('explains a blocked manual sleep without advancing the automatic deadline', async () => {
    vi.useFakeTimers();
    const base = createDefaultWorkspace();
    const manager = new TabViewManager(createFakeWindow() as never, { taskReason: () => '文件正在下载' });
    try {
      manager.setContentBounds({ x: 0, y: 0, width: 800, height: 600 });
      manager.setWorkspace(base);
      manager.setWorkspace(createContainer(base, { groupId: 'g_work', name: 'Client', color: '#f5222d' }));
      const nextAt = Date.now() + 600_000;
      await vi.advanceTimersByTimeAsync(20_000);
      expect(await manager.sleepContainer('c_admin')).toMatchObject({ state: 'awake', reason: '文件正在下载', nextAt });
      expect(manager.getSleepMarkers()).toEqual({});
    } finally {
      manager.dispose();
      vi.useRealTimers();
    }
  });

  it.each(['switch back', 'task starts', 'disabled'])('cancels pending sleep when %s during storage flush', async reason => {
    vi.useFakeTimers();
    const base = createDefaultWorkspace();
    const client = createContainer(base, { groupId: 'g_work', name: 'Client', color: '#f5222d' });
    let busy = false;
    const manager = new TabViewManager(createFakeWindow() as never, { taskReason: () => busy ? '任务进行中' : undefined });
    const prepare = vi.spyOn(sleep, 'prepareSleep').mockImplementation(async () => {
      if (reason === 'switch back') manager.setWorkspace(activateContainer(client, 'c_admin'));
      if (reason === 'task starts') busy = true;
      if (reason === 'disabled') manager.setWorkspace({ ...client, ui: { ...client.ui, deepSleepMinutes: 0 } });
      return [{ origin: 'https://www.baidu.com', history: { index: 0, entries: [] }, storage: [] }];
    });
    try {
      manager.setContentBounds({ x: 0, y: 0, width: 800, height: 600 });
      manager.setWorkspace(base);
      const first = electronMock.createdViews.at(-1)!;
      manager.setWorkspace(client);
      await vi.advanceTimersByTimeAsync(600_000);
      expect(prepare).toHaveBeenCalledOnce();
      expect(first.webContents.closed).toBe(false);
    } finally {
      manager.dispose();
      prepare.mockRestore();
      vi.useRealTimers();
    }
  });

  it('routes window open requests to a new-tab callback without navigating the current view', () => {
    electronMock.createdViews.length = 0;
    const openRequests: Array<{ containerId: string; url: string }> = [];
    const window = createFakeWindow();
    const manager = new TabViewManager(window as never, {
      onOpenUrlInNewTab: (containerId, url) => openRequests.push({ containerId, url })
    });
    const workspace = createDefaultWorkspace(1_783_200_000_000);
    const containerId = workspace.activeContainerId!;

    manager.setContentBounds({ x: 10, y: 20, width: 800, height: 600 });
    manager.setWorkspace(workspace);

    const view = electronMock.createdViews[0];
    const handler = view.webContents.setWindowOpenHandler.mock.calls[0][0] as (input: { url: string }) => { action: string };
    const result = handler({ url: 'http://fixture.local/opened?source=target-blank' });

    expect(result).toEqual({ action: 'deny' });
    expect(openRequests).toEqual([{ containerId, url: 'http://fixture.local/opened?source=target-blank' }]);
    expect(view.webContents.loadedUrls).toEqual(['https://www.baidu.com']);
  });

  it('keeps a new address when a restored page reports late navigation events', async () => {
    electronMock.createdViews.length = 0;
    const updates: Array<{ url?: string }> = [];
    const manager = new TabViewManager(createFakeWindow() as never, {
      onTabRuntimeUpdate: (_id, update) => updates.push(update)
    });
    const workspace = createDefaultWorkspace();
    const previousUrl = workspace.tabs[0].url;
    const nextUrl = 'https://fixture.local/after-restart';
    manager.setContentBounds({ x: 0, y: 0, width: 800, height: 600 });
    manager.setWorkspace(workspace);
    manager.setWorkspace({ ...workspace, tabs: [{ ...workspace.tabs[0], url: nextUrl }] });
    const view = electronMock.createdViews[0];
    emitWebContentsEvent(view, 'did-navigate', {}, previousUrl, 200);
    emitWebContentsEvent(view, 'did-stop-loading');
    await Promise.resolve();
    expect(updates.filter((update) => update.url).map((update) => update.url)).toEqual([nextUrl]);
  });

  it('only marks successful HTTP navigations as successful visits', async () => {
    electronMock.createdViews.length = 0;
    const updates: Array<{ tabId: string; update: { url?: string; visitSucceeded?: boolean } }> = [];
    const window = createFakeWindow();
    const manager = new TabViewManager(window as never, {
      onTabRuntimeUpdate: (tabId, update) => updates.push({ tabId, update })
    });
    const workspace = createDefaultWorkspace(1_783_200_000_000);
    const activeTabId = workspace.activeTabByContainer[workspace.activeContainerId!];

    manager.setContentBounds({ x: 10, y: 20, width: 800, height: 600 });
    manager.setWorkspace(workspace);
    await Promise.resolve();

    const view = electronMock.createdViews[0];
    emitWebContentsEvent(view, 'did-start-loading');
    view.webContents.loadedUrls.push('http://fixture.local/history-fail?code=503');
    emitWebContentsEvent(view, 'did-navigate', {}, 'http://fixture.local/history-fail?code=503', 503);
    emitWebContentsEvent(view, 'did-finish-load');
    expect(updates.at(-1)).toEqual({
      tabId: activeTabId,
      update: {
        url: 'http://fixture.local/history-fail?code=503',
        title: 'Fake Page',
        lastError: null,
        visitSucceeded: false
      }
    });

    emitWebContentsEvent(view, 'did-start-loading');
    view.webContents.loadedUrls.push('http://fixture.local/history-success?name=admin');
    emitWebContentsEvent(view, 'did-navigate', {}, 'http://fixture.local/history-success?name=admin', 200);
    emitWebContentsEvent(view, 'did-finish-load');
    expect(updates.at(-1)).toEqual({
      tabId: activeTabId,
      update: {
        url: 'http://fixture.local/history-success?name=admin',
        title: 'Fake Page',
        lastError: null,
        visitSucceeded: true
      }
    });
  });

  it('marks failed main-frame loads without treating stopped navigations as restore failures', () => {
    electronMock.createdViews.length = 0;
    const updates: Array<{ tabId: string; update: { lastError?: string | null; isLoading?: boolean } }> = [];
    const window = createFakeWindow();
    const manager = new TabViewManager(window as never, {
      onTabRuntimeUpdate: (tabId, update) => updates.push({ tabId, update })
    });
    const workspace = createDefaultWorkspace(1_783_200_000_000);
    const activeTabId = workspace.activeTabByContainer[workspace.activeContainerId!];

    manager.setContentBounds({ x: 10, y: 20, width: 800, height: 600 });
    manager.setWorkspace(workspace);

    const view = electronMock.createdViews[0];
    emitWebContentsEvent(view, 'did-start-loading');
    expect(updates.at(-1)).toEqual({ tabId: activeTabId, update: { isLoading: true, lastError: null } });

    emitWebContentsEvent(view, 'did-fail-load', {}, -105, 'ERR_NAME_NOT_RESOLVED', 'http://unavailable.local', true);
    expect(updates.at(-1)).toEqual({
      tabId: activeTabId,
      update: {
        isLoading: false,
        navigation: { canNavigateBack: false, canNavigateForward: false },
        lastError: 'ERR_NAME_NOT_RESOLVED (-105): http://unavailable.local'
      }
    });

    emitWebContentsEvent(view, 'did-fail-load', {}, -3, 'ERR_ABORTED', 'http://unavailable.local', true);
    expect(updates.at(-1)).toEqual({
      tabId: activeTabId,
      update: {
        isLoading: false,
        navigation: { canNavigateBack: false, canNavigateForward: false },
        lastError: null
      }
    });
  });

  it('destroys all runtime views for one container without closing other container views', () => {
    electronMock.createdViews.length = 0;
    const window = createFakeWindow();
    const manager = new TabViewManager(window as never);
    const base = createDefaultWorkspace(1_783_200_000_000);
    const adminId = base.containers[0].id;
    const withAdminSecondTab = createTab(base, adminId, 'https://fixture.local/admin-2', 1_783_200_001_000);
    const withClient = createContainer(withAdminSecondTab, {
      groupId: base.groups[0].id,
      name: 'Client',
      color: '#f5222d'
    }, 1_783_200_002_000);
    const clientId = withClient.activeContainerId!;
    const workspace = activateContainer(withClient, adminId);

    manager.setContentBounds({ x: 10, y: 20, width: 800, height: 600 });
    manager.setWorkspace(workspace);
    manager.refreshTabs(workspace.tabs);

    const adminViews = electronMock.createdViews.filter((view) => view.webPreferences.partition === `persist:${adminId}`);
    const clientViews = electronMock.createdViews.filter((view) => view.webPreferences.partition === `persist:${clientId}`);
    expect(adminViews).toHaveLength(2);
    expect(clientViews).toHaveLength(1);
    adminViews[0].webContents.devToolsOpened = true;

    (manager as unknown as { destroyContainerViews(containerId: string): void }).destroyContainerViews(adminId);

    expect(adminViews.every((view) => view.webContents.closed)).toBe(true);
    expect(adminViews.reduce((calls, view) => calls + view.webContents.closeDevToolsCalls, 0)).toBe(1);
    expect(clientViews[0].webContents.closed).toBe(false);
    expect(window.contentView.removedViews).toHaveLength(adminViews.length);
    for (const view of adminViews) {
      expect(window.contentView.removedViews).toContain(view);
    }
    expect(window.contentView.removedViews).not.toContain(clientViews[0]);
  });

  it('keeps inactive tab DevTools alive when switching tabs to avoid recreating the dock', () => {
    electronMock.createdViews.length = 0;
    const window = createFakeWindow();
    const manager = new TabViewManager(window as never);
    const base = createDefaultWorkspace(1_783_200_000_000);
    const containerId = base.containers[0].id;
    const withSecondTab = createTab(base, containerId, 'https://fixture.local/second', 1_783_200_001_000);
    const firstTabId = withSecondTab.tabs[0].id;
    const secondTabId = withSecondTab.tabs[1].id;
    const withFirstDevTools = updateTabDevTools(withSecondTab, firstTabId, { open: true, dock: 'right' }, 1_783_200_002_000);
    const withBothDevTools = updateTabDevTools(withFirstDevTools, secondTabId, { open: true, dock: 'bottom' }, 1_783_200_003_000);
    const firstActive = activateTab(withBothDevTools, firstTabId);
    const secondActive = activateTab(withBothDevTools, secondTabId);

    manager.setContentBounds({ x: 10, y: 20, width: 800, height: 600 });
    manager.setWorkspace(firstActive);
    const firstView = electronMock.createdViews[0];
    expect(firstView.webContents.devToolsOpened).toBe(true);

    manager.setWorkspace(secondActive);
    const secondView = electronMock.createdViews[1];

    expect(firstView.webContents.closeDevToolsCalls).toBe(0);
    expect(firstView.webContents.devToolsOpened).toBe(true);
    expect(secondView.webContents.devToolsOpened).toBe(true);
  });

  it('keeps inactive tab bounds stable while DevTools is open to avoid dock relayout flicker', () => {
    electronMock.createdViews.length = 0;
    const window = createFakeWindow();
    const manager = new TabViewManager(window as never);
    const contentBounds = { x: 10, y: 20, width: 800, height: 600 };
    const base = createDefaultWorkspace(1_783_200_000_000);
    const containerId = base.containers[0].id;
    const withSecondTab = createTab(base, containerId, 'https://fixture.local/second', 1_783_200_001_000);
    const firstTabId = withSecondTab.tabs[0].id;
    const secondTabId = withSecondTab.tabs[1].id;
    const withFirstDevTools = updateTabDevTools(withSecondTab, firstTabId, { open: true, dock: 'right' }, 1_783_200_002_000);
    const withBothDevTools = updateTabDevTools(withFirstDevTools, secondTabId, { open: false, dock: 'bottom' }, 1_783_200_003_000);
    const firstActive = activateTab(withBothDevTools, firstTabId);
    const secondActive = activateTab(withBothDevTools, secondTabId);

    manager.setContentBounds(contentBounds);
    manager.setWorkspace(firstActive);
    const firstView = electronMock.createdViews[0];
    expect(firstView.webContents.devToolsOpened).toBe(true);

    manager.setWorkspace(secondActive);

    expect(firstView.bounds.at(-1)).toEqual(contentBounds);
  });

  it('keeps browser web contents visible while shell overlays are active', () => {
    electronMock.createdViews.length = 0;
    const window = createFakeWindow();
    const manager = new TabViewManager(window as never);
    const contentBounds = { x: 10, y: 20, width: 800, height: 600 };
    const workspace = createDefaultWorkspace(1_783_200_000_000);

    manager.setContentBounds(contentBounds);
    manager.setWorkspace(workspace);
    const activeView = electronMock.createdViews[0];
    expect(activeView.bounds.at(-1)).toEqual(contentBounds);

    (manager as unknown as { setShellOverlayActive(active: boolean): void }).setShellOverlayActive(true);
    expect(activeView.bounds.at(-1)).toEqual(contentBounds);

    (manager as unknown as { setShellOverlayActive(active: boolean): void }).setShellOverlayActive(false);
    expect(activeView.bounds.at(-1)).toEqual(contentBounds);
  });

  it('routes F12 from focused DevTools frontend back to the owning tab shortcut callback', () => {
    electronMock.createdViews.length = 0;
    const shortcuts: Array<{ tabId: string; dock: string }> = [];
    const window = createFakeWindow();
    const manager = new TabViewManager(window as never, {
      onDevToolsShortcutRequested: (tabId, dock) => shortcuts.push({ tabId, dock })
    });
    const base = createDefaultWorkspace(1_783_200_000_000);
    const activeTabId = base.activeTabByContainer[base.activeContainerId!];
    const workspace = updateTabDevTools(base, activeTabId, { open: true, dock: 'right' }, 1_783_200_001_000);

    manager.setContentBounds({ x: 10, y: 20, width: 800, height: 600 });
    manager.setWorkspace(workspace);
    const view = electronMock.createdViews[0];
    const devToolsWebContents = view.webContents.devToolsWebContents;
    if (!devToolsWebContents) {
      throw new Error('Expected fake DevTools webContents');
    }

    emitWebContentsEvent({ webContents: devToolsWebContents }, 'before-input-event', createPreventableEvent(), {
      type: 'keyDown',
      key: 'F12',
      code: 'F12'
    });

    expect(shortcuts).toEqual([{ tabId: activeTabId, dock: 'right' }]);
  });

  it('reports user-closed DevTools for the owning tab so persisted state is not reopened on tab switch', () => {
    electronMock.createdViews.length = 0;
    const closedTabIds: string[] = [];
    const window = createFakeWindow();
    const manager = new TabViewManager(window as never, {
      onDevToolsClosed: (tabId) => closedTabIds.push(tabId)
    });
    const base = createDefaultWorkspace(1_783_200_000_000);
    const activeTabId = base.activeTabByContainer[base.activeContainerId!];
    const workspace = updateTabDevTools(base, activeTabId, { open: true, dock: 'right' }, 1_783_200_001_000);

    manager.setContentBounds({ x: 10, y: 20, width: 800, height: 600 });
    manager.setWorkspace(workspace);
    const view = electronMock.createdViews[0];

    view.webContents.devToolsOpened = false;
    emitWebContentsEvent(view, 'devtools-closed');

    expect(closedTabIds).toEqual([activeTabId]);
  });

  it('does not report the internal close used while reopening DevTools in another dock', () => {
    electronMock.createdViews.length = 0;
    const closedTabIds: string[] = [];
    const window = createFakeWindow();
    const manager = new TabViewManager(window as never, {
      onDevToolsClosed: (tabId) => closedTabIds.push(tabId)
    });
    const base = createDefaultWorkspace(1_783_200_000_000);
    const activeTabId = base.activeTabByContainer[base.activeContainerId!];
    const workspace = updateTabDevTools(base, activeTabId, { open: true, dock: 'right' }, 1_783_200_001_000);

    manager.setContentBounds({ x: 10, y: 20, width: 800, height: 600 });
    manager.setWorkspace(workspace);

    expect(manager.openDevToolsActive('bottom')).toBe(true);
    expect(closedTabIds).toEqual([]);
  });

  it('opens a Chrome-like page context menu and routes link actions to containers', () => {
    electronMock.createdViews.length = 0;
    electronMock.popupCalls.length = 0;
    electronMock.Menu.buildFromTemplate.mockClear();
    electronMock.clipboard.writeText.mockClear();
    const openRequests: Array<{ containerId: string; url: string }> = [];
    const window = createFakeWindow();
    const manager = new TabViewManager(window as never, {
      onOpenUrlInNewTab: (containerId, url) => openRequests.push({ containerId, url })
    });
    const base = createDefaultWorkspace(1_783_200_000_000);
    const adminId = base.containers[0].id;
    const withClient = createContainer(
      base,
      {
        groupId: base.groups[0].id,
        name: 'Client',
        color: '#f5222d'
      },
      1_783_200_001_000
    );
    const clientId = withClient.activeContainerId!;
    const workspace = activateContainer(withClient, adminId);

    manager.setContentBounds({ x: 10, y: 20, width: 800, height: 600 });
    manager.setWorkspace(workspace);

    const view = electronMock.createdViews[0];
    emitWebContentsEvent(view, 'context-menu', {}, createContextMenuParams({ linkURL: 'https://example.test/orders' }));

    expect(electronMock.Menu.buildFromTemplate).toHaveBeenCalledTimes(1);
    expect(electronMock.popupCalls).toHaveLength(1);
    const popupCall = electronMock.popupCalls[0] as { options: Record<string, unknown> };
    expect(popupCall).toMatchObject({
      options: {
        sourceType: 'mouse'
      }
    });
    expect(popupCall.options).not.toHaveProperty('x');
    expect(popupCall.options).not.toHaveProperty('y');
    const template = electronMock.Menu.buildFromTemplate.mock.calls[0][0] as TestMenuItem[];
    expect(template.map((item) => item.label ?? item.type)).toContain('在当前容器新标签打开');
    expect(template.map((item) => item.label ?? item.type)).toContain('在指定容器打开');
    expect(template.map((item) => item.label ?? item.type)).toContain('复制链接');
    expect(template.map((item) => item.label ?? item.type)).toContain('检查元素');

    findMenuItem(template, '在当前容器新标签打开').click?.();
    expect(openRequests).toContainEqual({ containerId: adminId, url: 'https://example.test/orders' });

    const openInContainer = findMenuItem(template, '在指定容器打开');
    const clientMenuItem = findMenuItem(openInContainer.submenu ?? [], 'Client');
    clientMenuItem.click?.();
    expect(openRequests).toContainEqual({ containerId: clientId, url: 'https://example.test/orders' });

    findMenuItem(template, '复制链接').click?.();
    expect(electronMock.clipboard.writeText).toHaveBeenCalledWith('https://example.test/orders');

    findMenuItem(template, '检查元素').click?.();
    expect(view.webContents.inspectElement).toHaveBeenCalledWith(40, 80);
  });
});

function createFakeWindow() {
  return {
    contentView: {
      addedViews: [] as unknown[],
      removedViews: [] as unknown[],
      addChildView(view: unknown): void {
        this.addedViews.push(view);
      },
      removeChildView(view: unknown): void {
        this.removedViews.push(view);
      }
    }
  };
}

function createPreventableEvent(): { defaultPrevented: boolean; preventDefault: () => void } {
  return {
    defaultPrevented: false,
    preventDefault(): void {
      this.defaultPrevented = true;
    }
  };
}

function emitWebContentsEvent(
  view: { webContents: { events: Map<string, (...args: unknown[]) => void> } },
  event: string,
  ...args: unknown[]
): void {
  const handler = view.webContents.events.get(event);
  if (!handler) {
    throw new Error(`Missing fake webContents event handler: ${event}`);
  }
  handler(...args);
}

interface TestMenuItem {
  label?: string;
  type?: string;
  submenu?: TestMenuItem[];
  click?: () => void;
}

function findMenuItem(items: TestMenuItem[], label: string): TestMenuItem {
  for (const item of items) {
    if (item.label === label) {
      return item;
    }
    if (item.submenu) {
      const nested = item.submenu.find((submenuItem) => submenuItem.label === label);
      if (nested) {
        return nested;
      }
    }
  }
  throw new Error(`Menu item not found: ${label}`);
}

function createContextMenuParams(input: Partial<Electron.ContextMenuParams>): Electron.ContextMenuParams {
  return {
    x: 40,
    y: 80,
    frame: null,
    linkURL: '',
    linkText: '',
    pageURL: 'https://example.test/',
    frameURL: 'https://example.test/',
    srcURL: '',
    mediaType: 'none',
    hasImageContents: false,
    isEditable: false,
    selectionText: '',
    titleText: '',
    altText: '',
    suggestedFilename: '',
    selectionRect: { x: 0, y: 0, width: 0, height: 0 },
    selectionStartOffset: 0,
    referrerPolicy: { policy: 'default', url: '' },
    misspelledWord: '',
    dictionarySuggestions: [],
    frameCharset: 'utf-8',
    formControlType: 'none',
    spellcheckEnabled: false,
    menuSourceType: 'mouse',
    mediaFlags: {
      inError: false,
      isPaused: false,
      isMuted: false,
      hasAudio: false,
      isLooping: false,
      isControlsVisible: false,
      canToggleControls: false,
      canPrint: false,
      canSave: false,
      canShowPictureInPicture: false,
      isShowingPictureInPicture: false,
      canRotate: false,
      canLoop: false
    },
    editFlags: {
      canUndo: false,
      canRedo: false,
      canCut: false,
      canCopy: false,
      canPaste: false,
      canDelete: false,
      canSelectAll: true,
      canEditRichly: false
    },
    ...input
  };
}
