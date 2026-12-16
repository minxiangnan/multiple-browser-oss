import {
  BaseWindow,
  BrowserWindow,
  Menu,
  WebContentsView,
  app,
  dialog,
  globalShortcut,
  ipcMain as contentIpc,
  session,
  webContents as electronWebContents
} from 'electron';
import type { MenuItemConstructorOptions, WebContents } from 'electron';
import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { TabViewManager } from './browser/TabViewManager';
import type { ViewBounds } from './browser/bounds';
import { DownloadManager } from './downloads/DownloadManager';
import {
  activateContainer,
  activateTab,
  clearContainerData,
  closeTab,
  createBookmark,
  createContainer,
  createExtensionInstall,
  createGlobalRefreshPlan,
  createGroup,
  createTab,
  deleteBookmark,
  deleteContainer,
  deleteGroup,
  getContainerPartition,
  markRefreshResult,
  markWorkspaceSaved,
  moveContainerToGroup,
  openBookmarkInContainer,
  recordContainerSitePermission,
  recordSuccessfulUrlVisit,
  removeExtensionInstall,
  reorderContainers,
  reorderGroups,
  renameGroup,
  renameContainer,
  setGroupCollapsed,
  setExtensionEnabled,
  setExtensionPinned,
  setExtensionScope,
  updateTabDevTools,
  updateTabRuntimeState,
  updateActiveTabUrl,
  updateBookmark,
  updateContainerDevTools,
  updateContainerNotes,
  updateContainerViewport,
  updateExtensionInstall,
  updateUiPreferences,
  type CreateExtensionInstallInput,
  type DevToolsDock,
  type DevToolsUpdate,
  type ExtensionCompatibilityRecord,
  type ExtensionDebugTarget,
  type ExtensionDebugTargetType,
  type ExtensionDetails,
  type ExtensionInstall,
  type ExtensionInstallScope,
  type TabRuntimeUpdate,
  type UiPreferencesUpdate,
  type ViewportUpdate,
  type WorkspaceState
} from './domain/workspace';
import { prepareUnpackedExtensionInstall, prepareZipExtensionInstall, readManagedExtensionInstall } from './extensions/ExtensionInstaller';
import { registerTestIpc } from './ipc/testIpc';
import { WorkspaceStore } from './stores/WorkspaceStore';
import { StartupPassword } from './stores/StartupPassword';
import { ReleaseUpdates } from './updates';
import { ContainerNetwork } from './network/ContainerNetwork';
import type { NetworkSelection, NetworkChange, NetworkSettingsInput, KeyOperation } from '../shared/network';
import type { BrowserCommand } from '../shared/browserShortcuts';
import { IPC_CHANNELS, IPC_EVENTS } from '../shared/ipcChannels';

let mainWindow: BaseWindow | null = null;
let lockWindow: BrowserWindow | null = null;
let startupPassword: StartupPassword;
let shellView: WebContentsView | null = null;
const updates = new ReleaseUpdates(status => shellView?.webContents.send(IPC_EVENTS.updateChanged, status));
let workspaceStore: WorkspaceStore | null = null;
let networks: ContainerNetwork;
const containerReady = new Map<string, Promise<void>>();
let tabViewManager: TabViewManager | null = null;
let downloadManager: DownloadManager | null = null;
let extensionPopupWindow: BrowserWindow | null = null;
let latestContentBounds: ViewBounds | null = null;
let shellOverlayActive = false;
let closeConfirmed = false;
const viewportWheelZoomStep = 0.1;
const minViewportWheelScale = 0.25;
const maxViewportWheelScale = 3;
const devToolsShortcutDedupMs = 150;
const globalRefreshStepDelayMs = process.env.MB_E2E === '1' ? 220 : 140;
let lastDevToolsShortcut: { tabId: string; dock: DevToolsDock; at: number } | null = null;
let activeGlobalRefreshRun: Promise<void> | null = null;
let focusedWindowF12Registered = false;

function openApplication(): void {
  const current = mainWindow ?? lockWindow;
  if (current) {
    if (current.isMinimized()) current.restore();
    if (current.isVisible() && current.getOpacity() > 0) current.focus();
    return;
  }
  if (!startupPassword.enabled) return createWindow();
  const lock = new BrowserWindow({
    title: 'Multi Browser', width: 424, height: 370, frame: false, resizable: false,
    show: false, backgroundColor: '#f7faff',
    webPreferences: {
      preload: join(__dirname, '../preload/index.cjs'), additionalArguments: ['--mb-locked'],
      contextIsolation: true, nodeIntegration: false, sandbox: false, devTools: false
    }
  });
  lockWindow = lock;
  lock.on('closed', () => { lockWindow = null; });
  lock.once('ready-to-show', () => lock.show());
  lock.webContents.on('will-navigate', event => event.preventDefault());
  lock.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  lock.webContents.ipc.handle(IPC_CHANNELS.windowClose, () => lock.close());
  lock.webContents.ipc.handle(IPC_CHANNELS.passwordUnlock, async (event, password: string) => {
    if (event.senderFrame !== lock.webContents.mainFrame) return '请使用解锁窗口。';
    const error = await startupPassword.verify(password);
    if (error || lock !== lockWindow) return error;
    createWindow();
    lock.destroy();
    return null;
  });
  if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) void lock.loadURL(process.env.ELECTRON_RENDERER_URL);
  else void lock.loadFile(join(__dirname, '../renderer/index.html'));
}

function createWindow(): void {
  mainWindow = new BaseWindow({
    width: 1440,
    height: 900,
    minWidth: 1120,
    minHeight: 720,
    title: 'Multi Browser',
    frame: false,
    backgroundColor: '#e7eaee',
    opacity: process.platform === 'win32' ? 0 : 1,
    show: false
  });

  shellView = new WebContentsView({
    webPreferences: {
      preload: join(__dirname, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });
  shellView.setBackgroundColor('#00000000');
  mainWindow.contentView.addChildView(shellView);
  tabViewManager = new TabViewManager(mainWindow, {
    prepareContainer,
    taskReason: (id) => downloadManager?.hasActiveDownload(id) ? '文件正在下载' : networks.hasRequests(id) ? '有网络请求尚未完成' : undefined,
    protectionReason: (page) => networks.protectionReason(page),
    onSleepChanged: (markers) => shellView?.webContents.send(IPC_EVENTS.sleepChanged, markers),
    onTabRuntimeUpdate: persistTabRuntimeUpdate,
    onOpenUrlInNewTab: createContainerTabFromWindowOpen,
    onTabClosedByPage: (tabId) => updateWorkspace((workspace) => closeTab(workspace, tabId)),
    onContentFocused: () => {
      if (!shellOverlayActive) shellView?.webContents.send(IPC_EVENTS.contentFocused);
    },
    onDevToolsShortcutRequested: (tabId, dock) => toggleActiveDevToolsDockFromShortcut(tabId, dock),
    onDevToolsClosed: persistTabDevToolsClosed,
    onViewportZoomRequested: updateViewportScaleFromWheel
  });
  layoutShellView();

  const shell = shellView.webContents;
  shell.on('will-navigate', event => event.preventDefault());
  shell.setWindowOpenHandler(() => ({ action: 'deny' }));
  registerIpc(shell.ipc, showOnFirstPaint(mainWindow, shell));
  if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) {
    void shell.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    void shell.loadFile(join(__dirname, '../renderer/index.html'));
  }

  mainWindow.on('resize', layoutShellView);
  mainWindow.on('focus', registerFocusedWindowShortcuts);
  mainWindow.on('blur', unregisterFocusedWindowShortcuts);
  mainWindow.on('maximize', () => shellView?.webContents.send(IPC_EVENTS.windowMaximized, true));
  mainWindow.on('unmaximize', () => shellView?.webContents.send(IPC_EVENTS.windowMaximized, false));
  const window = mainWindow;
  let confirmingClose = false;
  let flushing = false;
  async function finishClose(install = false) {
    if (flushing || window.isDestroyed()) return;
    flushing = true;
    try {
      await Promise.all(Array.from(containerReady.keys(), async id => {
        const partition = session.fromPartition(getContainerPartition(id));
        partition.flushStorageData();
        await partition.cookies.flushStore();
      }));
      if (window.isDestroyed()) return;
      if (install) await updates.install();
      else {
        closeApproved = true;
        window.close();
      }
    } catch {
      if (install) throw new Error('保存容器数据失败，请检查磁盘空间后重试。');
      dialog.showErrorBox('容器数据保存失败', '请检查磁盘空间和数据目录权限，然后重新关闭窗口。');
    } finally {
      flushing = false;
    }
  }
  let closeApproved = false;
  shell.ipc.handle(IPC_CHANNELS.updateInstall, async event => {
    if (event.senderFrame !== shell.mainFrame || updates.status.phase !== 'ready' || flushing) return;
    if (activeGlobalRefreshRun || Array.from(containerReady.keys()).some(id => downloadManager?.hasActiveDownload(id))) {
      throw new Error('有文件下载或全局刷新正在进行，请稍后安装。');
    }
    await finishClose(true);
  });
  closeConfirmed = false;
  window.on('close', (event) => {
    if (closeApproved || (updates.status.phase === 'installing' && !flushing)) return;
    event.preventDefault();
    if (flushing) return;
    if (closeConfirmed) {
      closeConfirmed = false;
      void finishClose();
      return;
    }
    const shell = shellView?.webContents;
    if (shell && !shell.isDestroyed() && !shell.isCrashed() && !shell.isLoadingMainFrame() && window.isVisible()) {
      shell.focus();
      shell.send(IPC_EVENTS.windowCloseRequested);
      return;
    }
    if (confirmingClose) return;
    confirmingClose = true;
    void dialog.showMessageBox(window, {
      type: 'question', title: 'Multi Browser', message: '确定关闭主窗口吗？',
      detail: '所有容器中的网页都将关闭，未保存的内容可能丢失。',
      buttons: ['取消', '确认关闭'], defaultId: 0, cancelId: 0, noLink: true
    }).then(({ response }) => {
      if (response !== 1 || window.isDestroyed()) return;
      void finishClose();
    }).catch(console.error).finally(() => { confirmingClose = false; });
  });
  mainWindow.on('closed', () => {
    updates.stop();
    unregisterFocusedWindowShortcuts();
    extensionPopupWindow?.destroy();
    const closingTabs = tabViewManager;
    const closingShell = shellView;
    mainWindow = null;
    shellView = null;
    tabViewManager = null;
    latestContentBounds = null;
    shellOverlayActive = false;
    closingTabs?.dispose();
    closingShell?.webContents.close();
  });
}

function showOnFirstPaint(window: BaseWindow, shell: WebContents): Promise<void> {
  return new Promise(resolve => {
    const ipc = shell.ipc;
    let fallback: NodeJS.Timeout | undefined;
    function startFallback() {
      // Paint timing may be suppressed for a minimized or occluded window.
      fallback = setTimeout(reveal, 5000);
    }
    function reveal() {
      clearTimeout(fallback);
      ipc.off(IPC_CHANNELS.shellPainted, reveal);
      shell.off('did-finish-load', startFallback);
      window.off('closed', reveal);
      if (!window.isDestroyed()) {
        if (process.platform === 'win32') window.setOpacity(1);
        if (!window.isMinimized()) {
          window.show();
          window.focus();
        }
      }
      resolve();
    }
    if (process.platform !== 'win32') {
      shell.once('did-finish-load', reveal);
      return;
    }
    // Windows paints the BaseWindow background before attaching its first Chromium frame.
    // Prime that surface invisibly and wait for actual content, not the document load event.
    window.showInactive();
    ipc.once(IPC_CHANNELS.shellPainted, reveal);
    shell.once('did-finish-load', startFallback);
    window.once('closed', reveal);
  });
}

function installApplicationMenu(): void {
  const macMenus: MenuItemConstructorOptions[] = process.platform === 'darwin'
    ? [{ role: 'appMenu' }, { role: 'editMenu' }]
    : [];
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      ...macMenus,
      {
        label: 'Multi Browser',
        visible: false,
        submenu: [
          {
            label: 'Toggle DevTools',
            accelerator: 'F12',
            visible: false,
            acceleratorWorksWhenHidden: true,
            click: () => toggleActiveDevToolsDockFromFocusedShortcut('right')
          }
        ]
      }
    ])
  );
}

function registerFocusedWindowShortcuts(): void {
  if (focusedWindowF12Registered) {
    return;
  }
  focusedWindowF12Registered = globalShortcut.register('F12', () => toggleActiveDevToolsDockFromFocusedShortcut('right'));
}

function unregisterFocusedWindowShortcuts(): void {
  if (!focusedWindowF12Registered) {
    return;
  }
  globalShortcut.unregister('F12');
  focusedWindowF12Registered = false;
}

function layoutShellView(): void {
  if (!mainWindow || !shellView) {
    return;
  }
  const bounds = mainWindow.getContentBounds();
  shellView.setBounds({ x: 0, y: 0, width: bounds.width, height: bounds.height });
}

// Workspace calls are registered only on the unlocked shell, never on the login window.
function registerIpc(ipcMain: Electron.IpcMain, visible: Promise<void>): void {
  ipcMain.handle(IPC_CHANNELS.updateStatus, () => updates.status);
  ipcMain.handle(IPC_CHANNELS.updateDownload, event => {
    if (event.senderFrame === shellView?.webContents.mainFrame) return updates.download();
  });
  ipcMain.handle(IPC_CHANNELS.updateCheck, event => {
    if (event.senderFrame === shellView?.webContents.mainFrame) return updates.check();
  });
  ipcMain.handle(IPC_CHANNELS.passwordEnabled, () => startupPassword.enabled);
  ipcMain.handle(IPC_CHANNELS.passwordChange, (event, current: string, replacement: string | null) => {
    if (event.senderFrame !== shellView?.webContents.mainFrame || replacement === undefined) return '无效的密码操作。';
    return startupPassword.verify(current, replacement);
  });
  ipcMain.handle(IPC_CHANNELS.stateGet, async (event) => {
    await visible;
    if (event.sender !== shellView?.webContents) return;
    // Defer disk reads and key migration until the shell has painted its loading screen.
    const store = workspaceStore ?? new WorkspaceStore(app.getPath('userData'));
    const initial = store.load();
    if (!workspaceStore) {
      networks.migrateKeys(initial, workspace => store.save(workspace));
      networks.checkReferences(initial);
      workspaceStore = store;
    }
    syncRuntimeWorkspace(initial);
    updates.start();
    return initial;
  });
  ipcMain.handle(IPC_CHANNELS.sshKeys, (event, operation: KeyOperation) => {
    if (event.sender !== shellView?.webContents) throw new Error('仅主界面可管理 SSH 密钥');
    const workspace = workspaceStore?.load();
    if (!workspace) throw new Error('工作区尚未就绪');
    networks.assertIdle();
    return networks.keys.manage(operation, workspace);
  });
  ipcMain.handle(IPC_CHANNELS.sshFingerprint, (event, host: string, port: number) => {
    if (event.sender !== shellView?.webContents) throw new Error('仅主界面可读取 SSH 指纹');
    return networks.fingerprint(host, port);
  });
  ipcMain.handle(IPC_CHANNELS.networkTest, (event, input: NetworkSettingsInput, id?: string | { containerId: string }) => {
    if (event.sender !== shellView?.webContents) throw new Error('仅主界面可测试网络');
    const workspace = id ? workspaceStore?.load() : undefined;
    const saved = typeof id === 'object'
      ? workspace?.containers.find((item) => item.id === id.containerId)?.network
      : workspace?.networkProfiles.find((item) => item.id === id)?.profile;
    return networks.test(input, saved, typeof id === 'string' ? id : undefined);
  });
  ipcMain.handle(IPC_CHANNELS.profileExits, (event) => {
    if (event.sender !== shellView?.webContents) throw new Error('仅主界面可读取出口记录');
    return networks.profileExits(workspaceStore?.load().networkProfiles ?? []);
  });
  ipcMain.handle(IPC_CHANNELS.networkChange, (event, change: NetworkChange) => {
    if (event.sender !== shellView?.webContents) throw new Error('仅主界面可修改网络');
    const workspace = workspaceStore?.load();
    if (!workspace) throw new Error('工作区尚未就绪');
    return networks.changeProfile(workspace, change, (networkProfiles) =>
      updateWorkspace((latest) => ({ ...latest, networkProfiles })));
  });
  ipcMain.handle(IPC_CHANNELS.networkUpdate, async (event, id: string, input: NetworkSelection) => {
    if (event.sender !== shellView?.webContents) throw new Error('仅主界面可修改网络');
    const initial = workspaceStore?.load();
    const container = initial?.containers.find((item) => item.id === id);
    if (!initial || !container) throw new Error('找不到此容器');
    return networks.update(container, input, initial.networkProfiles, (network) => updateWorkspace((workspace) => {
      if (!workspace.containers.some((item) => item.id === id)) throw new Error('容器已被删除');
      return { ...workspace, containers: workspace.containers.map((item) => item.id === id ? { ...item, network, networkProfileId: 'profileId' in input ? input.profileId : undefined, updatedAt: Date.now() } : item) };
    }));
  });
  ipcMain.handle(IPC_CHANNELS.networkIssues, (event) => {
    if (event.sender !== shellView?.webContents) throw new Error('仅主界面可读取网络状态');
    return networks.issues();
  });
  ipcMain.handle(IPC_CHANNELS.networkExitIp, async (event, id: string, refresh = false) => {
    if (event.sender !== shellView?.webContents) throw new Error('仅主界面可查询出口 IP');
    const workspace = workspaceStore?.load();
    const container = workspace?.containers.find(item => item.id === id);
    if (!workspace || !container) throw new Error('找不到此容器');
    await prepareContainer(workspace, id);
    return networks.exitIp(container, refresh);
  });
  ipcMain.handle(IPC_CHANNELS.networkStatus, (event, id: string) => {
    if (event.sender !== shellView?.webContents) throw new Error('仅主界面可读取网络状态');
    return networks.status(id);
  });
  ipcMain.handle(IPC_CHANNELS.layoutSetContentBounds, (_event, bounds: ViewBounds) => {
    latestContentBounds = bounds;
    tabViewManager?.setContentBounds(bounds);
    syncViewStacking();
    return { ok: true };
  });
  ipcMain.handle(IPC_CHANNELS.layoutSetShellOverlay, (_event, input: { active?: boolean }) => {
    shellOverlayActive = input.active === true;
    tabViewManager?.setShellOverlayActive(shellOverlayActive);
    syncViewStacking();
    return { ok: true };
  });
  ipcMain.handle(IPC_CHANNELS.groupCreate, (_event, input: { name?: string }) => {
    return updateWorkspace((workspace) => {
      const name = input.name?.trim() || `新建分组 ${workspace.groups.length + 1}`;
      return createGroup(workspace, name);
    });
  });
  ipcMain.handle(IPC_CHANNELS.groupRename, (_event, input: { id: string; name: string }) => {
    return updateWorkspace((workspace) => renameGroup(workspace, input.id, input.name));
  });
  ipcMain.handle(IPC_CHANNELS.groupSetCollapsed, (_event, input: { id: string; collapsed: boolean }) => {
    return updateWorkspace((workspace) => setGroupCollapsed(workspace, input.id, input.collapsed));
  });
  ipcMain.handle(IPC_CHANNELS.groupDelete, (_event, input: { id: string }) => {
    return updateWorkspace((workspace) => deleteGroup(workspace, input.id));
  });
  ipcMain.handle(IPC_CHANNELS.groupReorder, (_event, input: { orderedIds: string[] }) => {
    return updateWorkspace((workspace) => reorderGroups(workspace, input.orderedIds));
  });
  ipcMain.handle(IPC_CHANNELS.containerCreate, (_event, input: { groupId: string; name?: string; color?: string }) => {
    return updateWorkspace((workspace) => {
      const name = input.name?.trim() || `新建容器 ${workspace.containers.length + 1}`;
      const color = input.color || nextContainerColor(workspace.containers.length);
      return createContainer(workspace, { groupId: input.groupId, name, color });
    });
  });
  ipcMain.handle(IPC_CHANNELS.containerRename, (_event, input: { id: string; name: string }) => {
    return updateWorkspace((workspace) => renameContainer(workspace, input.id, input.name));
  });
  ipcMain.handle(IPC_CHANNELS.containerUpdateNotes, (_event, input: { id: string; note: string }) => {
    return updateWorkspace((workspace) => updateContainerNotes(workspace, input.id, input.note));
  });
  ipcMain.handle(IPC_CHANNELS.containerActivate, (_event, input: { id: string }) => {
    return updateWorkspace((workspace) => activateContainer(workspace, input.id));
  });
  ipcMain.handle(IPC_CHANNELS.sleepMarkers, (event) => {
    if (event.sender !== shellView?.webContents) throw new Error('仅主界面可查询休眠状态');
    return tabViewManager?.getSleepMarkers() ?? {};
  });
  ipcMain.handle(IPC_CHANNELS.containerSleep, (event, id: string, action: string) => {
    if (event.sender !== shellView?.webContents || !tabViewManager) throw new Error('仅主界面可管理休眠');
    if (action === 'sleep') return tabViewManager.sleepContainer(id);
    if (action === 'wake') {
      tabViewManager.wakeContainer(id);
      syncViewStacking();
    }
    return tabViewManager.sleepStatus(id);
  });
  ipcMain.handle(IPC_CHANNELS.containerMoveToGroup, (_event, input: { id: string; groupId: string }) => {
    return updateWorkspace((workspace) => moveContainerToGroup(workspace, input.id, input.groupId));
  });
  ipcMain.handle(IPC_CHANNELS.containerReorder, (_event, input: { groupId: string; orderedIds: string[] }) => {
    return updateWorkspace((workspace) => reorderContainers(workspace, input.groupId, input.orderedIds));
  });
  ipcMain.handle(IPC_CHANNELS.containerClearData, async (event, input: { id: string }) => {
    if (event.sender !== shellView?.webContents) throw new Error('仅主界面可清空容器数据');
    const updated = updateWorkspace((workspace) => clearContainerData(workspace, input.id));
    if (updated) {
      tabViewManager?.destroyContainerViews(input.id);
      await session.fromPartition(getContainerPartition(input.id)).clearStorageData();
      syncRuntimeWorkspace(updated);
    }
    return updated;
  });
  ipcMain.handle(IPC_CHANNELS.containerDelete, async (event, input: { id: string }) => {
    if (event.sender !== shellView?.webContents) throw new Error('仅主界面可删除容器');
    networks.assertIdle();
    const removed = workspaceStore?.load().containers.find((item) => item.id === input.id);
    tabViewManager?.destroyContainerViews(input.id);
    const updated = updateWorkspace((workspace) => deleteContainer(workspace, input.id));
    if (updated) {
      if (removed) networks.remove(removed);
      containerReady.delete(input.id);
      await session.fromPartition(getContainerPartition(input.id)).clearStorageData();
    }
    return updated;
  });
  ipcMain.handle(IPC_CHANNELS.viewportUpdateActive, (_event, input: ViewportUpdate) => {
    return updateWorkspace((workspace) => {
      if (!workspace.activeContainerId) {
        throw new Error('No active container');
      }
      return updateContainerViewport(workspace, workspace.activeContainerId, input);
    });
  });
  ipcMain.handle(IPC_CHANNELS.uiUpdatePreferences, (_event, input: UiPreferencesUpdate) => {
    return updateWorkspace((workspace) => updateUiPreferences(workspace, input));
  });
  ipcMain.handle(IPC_CHANNELS.workspaceRefreshAllTabs, (_event, input?: { stopLoading?: boolean }) => {
    return startGlobalRefresh(input?.stopLoading !== false);
  });
  ipcMain.handle(IPC_CHANNELS.bookmarkCreateActive, () => {
    return updateWorkspace((workspace) => {
      const activeTab = getActiveTab(workspace);
      return createBookmark(workspace, {
        containerId: activeTab.containerId,
        title: activeTab.title,
        url: activeTab.url,
        ...(activeTab.favicon ? { favicon: activeTab.favicon } : {})
      });
    });
  });
  ipcMain.handle(IPC_CHANNELS.bookmarkCreate, (_event, input: { containerId?: string; title?: string; url?: string; favicon?: string }) => {
    return updateWorkspace((workspace) =>
      createBookmark(workspace, {
        containerId: input.containerId,
        title: input.title?.trim() ?? '',
        url: input.url?.trim() ?? '',
        ...(input.favicon ? { favicon: input.favicon } : {})
      })
    );
  });
  ipcMain.handle(
    IPC_CHANNELS.bookmarkUpdate,
    (_event, input: { id: string; title?: string; url?: string; favicon?: string | null }) => {
      return updateWorkspace((workspace) =>
        updateBookmark(workspace, input.id, {
          ...(input.title !== undefined ? { title: input.title } : {}),
          ...(input.url !== undefined ? { url: input.url } : {}),
          ...(input.favicon !== undefined ? { favicon: input.favicon } : {})
        })
      );
    }
  );
  ipcMain.handle(IPC_CHANNELS.bookmarkDelete, (_event, input: { id: string }) => {
    return updateWorkspace((workspace) => deleteBookmark(workspace, input.id));
  });
  ipcMain.handle(IPC_CHANNELS.bookmarkOpen, (_event, input: { id: string; containerId?: string; newTab?: boolean }) => {
    return updateWorkspace((workspace) => {
      const containerId = input.containerId ?? workspace.activeContainerId;
      if (!containerId) {
        throw new Error('No active container');
      }
      return openBookmarkInContainer(workspace, input.id, containerId, Date.now(), input.newTab);
    });
  });
  ipcMain.handle(IPC_CHANNELS.tabCreateActive, (_event, input?: { url?: string }) => {
    return updateWorkspace((workspace) => {
      if (!workspace.activeContainerId) {
        throw new Error('No active container');
      }
      return createTab(workspace, workspace.activeContainerId, input?.url);
    });
  });
  ipcMain.handle(IPC_CHANNELS.tabActivate, (_event, input: { id: string }) => {
    return updateWorkspace((workspace) => activateTab(workspace, input.id));
  });
  ipcMain.handle(IPC_CHANNELS.tabClose, (_event, input: { id: string }) => {
    return updateWorkspace((workspace) => closeTab(workspace, input.id));
  });
  ipcMain.handle(IPC_CHANNELS.tabNavigateActive, (_event, input: string) => {
    const workspace = workspaceStore?.load();
    if (!workspace || !workspaceStore) {
      return null;
    }
    const updated = updateActiveTabUrl(workspace, input, Date.now(), { searchBaseUrl: process.env.MB_FIXTURE_BASE_URL });
    return saveWorkspace(updated);
  });
  ipcMain.handle(IPC_CHANNELS.tabReloadActive, () => ({ ok: tabViewManager?.reloadActive() ?? false }));
  ipcMain.handle(IPC_CHANNELS.tabStopActive, () => ({ ok: tabViewManager?.stopActive() ?? false }));
  ipcMain.handle(IPC_CHANNELS.tabNavigateBackActive, () => ({ ok: tabViewManager?.navigateBackActive() ?? false }));
  ipcMain.handle(IPC_CHANNELS.tabNavigateForwardActive, () => ({ ok: tabViewManager?.navigateForwardActive() ?? false }));
  ipcMain.handle(IPC_CHANNELS.devtoolsSetActive, (_event, input: DevToolsUpdate) => {
    const updated = updateWorkspace((workspace) => updateActiveTabDevTools(workspace, input));
    syncActiveDevToolsRuntime(updated);
    return updated;
  });
  ipcMain.handle(IPC_CHANNELS.devtoolsToggleActive, () => {
    const updated = updateWorkspace((workspace) => {
      const activeTab = getActiveWorkspaceTab(workspace);
      return updateActiveTabDevTools(workspace, { open: !activeTab.devTools.open });
    });
    syncActiveDevToolsRuntime(updated);
    return updated;
  });
  ipcMain.handle(IPC_CHANNELS.downloadList, () => downloadManager?.list() ?? []);
  ipcMain.handle(IPC_CHANNELS.downloadOpen, (_event, input: { id: string }) => downloadManager?.open(input.id) ?? { ok: false });
  ipcMain.handle(IPC_CHANNELS.downloadShowInFolder, (_event, input: { id: string }) =>
    downloadManager?.showInFolder(input.id) ?? { ok: false }
  );
  ipcMain.handle(IPC_CHANNELS.downloadCancel, (_event, input: { id: string }) => downloadManager?.cancel(input.id) ?? { ok: false });
  ipcMain.handle(IPC_CHANNELS.extensionInstallUnpacked, (_event, input?: { path?: string }) =>
    installExtension('unpacked', input?.path)
  );
  ipcMain.handle(IPC_CHANNELS.extensionInstallZip, (_event, input?: { path?: string }) =>
    installExtension('zip', input?.path)
  );
  ipcMain.handle(IPC_CHANNELS.extensionSetEnabled, async (_event, input: { id: string; enabled: boolean }) => {
    const updated = updateWorkspace((workspace) => setExtensionEnabled(workspace, input.id, input.enabled));
    if (!updated) {
      return null;
    }
    const extension = updated.extensions.find((item) => item.id === input.id);
    if (extension) {
      if (input.enabled) {
        await loadExtensionForContainers(extension, updated.containers);
      } else {
        unloadExtensionFromContainers(extension, updated);
      }
    }
    return workspaceStore?.load();
  });
  ipcMain.handle(IPC_CHANNELS.extensionSetPinned, (_event, input: { id: string; pinned: boolean }) => {
    return updateWorkspace((workspace) => setExtensionPinned(workspace, input.id, input.pinned));
  });
  ipcMain.handle(IPC_CHANNELS.extensionSetScope, async (_event, input: { id: string; scope: ExtensionInstallScope }) => {
    const workspace = workspaceStore?.load();
    if (!workspace || !workspaceStore) {
      return null;
    }
    const existing = workspace.extensions.find((item) => item.id === input.id);
    if (!existing) {
      return workspace;
    }

    unloadExtensionFromContainers(existing, workspace);
    const updated = setExtensionScope(workspace, input.id, input.scope);
    const extension = updated.extensions.find((item) => item.id === input.id);
    const runtimeId = extension?.enabled ? await loadExtensionForContainers(extension, updated.containers) : undefined;
    return updateWorkspace((current) => setExtensionRuntimeId(setExtensionScope(current, input.id, input.scope), input.id, runtimeId));
  });
  ipcMain.handle(IPC_CHANNELS.extensionGetDetails, (_event, input: { id: string }) => {
    const workspace = workspaceStore?.load();
    const extension = workspace?.extensions.find((item) => item.id === input.id);
    return extension ? buildExtensionDetails(extension) : null;
  });
  ipcMain.handle(IPC_CHANNELS.extensionReloadAll, async () => {
    const workspace = workspaceStore?.load();
    if (!workspace || !workspaceStore) {
      return { workspace: null, reloaded: [], failed: [{ id: 'workspace', name: 'Workspace', reason: 'Workspace unavailable' }] };
    }

    const reloaded: string[] = [];
    const failed: Array<{ id: string; name: string; reason: string }> = [];

    for (const extension of workspace.extensions.filter((item) => item.enabled)) {
      try {
        unloadExtensionFromContainers(extension, workspace);
        const refreshed = readManagedExtensionInstall(extension.id, extension.managedPath, extension.sourceType);
        const compatibilityRecord = extension.compatibilityRecord ?? createInitialCompatibilityRecord(refreshed, Date.now());
        const runtimeExtensionId = await loadExtensionForContainers(extension, workspace.containers);
        updateWorkspace((current) => updateExtensionInstall(current, { ...refreshed, runtimeExtensionId, compatibilityRecord }));
        reloaded.push(extension.name);
      } catch (error) {
        failed.push({
          id: extension.id,
          name: extension.name,
          reason: error instanceof Error ? error.message : String(error)
        });
      }
    }

    return { workspace: workspaceStore.load(), reloaded, failed };
  });
  ipcMain.handle(IPC_CHANNELS.extensionRemove, (_event, input: { id: string }) => {
    const workspace = workspaceStore?.load();
    if (!workspace || !workspaceStore) {
      return null;
    }
    const extension = workspace.extensions.find((item) => item.id === input.id);
    if (!extension) {
      return workspace;
    }
    const managedRoot = resolve(app.getPath('userData'), 'extensions');
    const managedPath = resolve(extension.managedPath);
    if (dirname(managedPath) !== managedRoot || managedPath !== join(managedRoot, extension.id)) {
      throw new Error('扩展目录与安装记录不匹配，无法移除');
    }
    unloadExtensionFromContainers(extension, workspace);
    rmSync(managedPath, { recursive: true, force: true });
    const updated = removeExtensionInstall(workspace, input.id);
    return saveWorkspace(updated);
  });
  ipcMain.handle(IPC_CHANNELS.extensionOpenPopup, async (_event, input: { id: string }) => openExtensionPopupById(input.id));
  ipcMain.handle(IPC_CHANNELS.extensionOpenDebugTarget, async (_event, input: { id: string; target: ExtensionDebugTargetType }) => {
    const workspace = workspaceStore?.load();
    const extension = workspace?.extensions.find((item) => item.id === input.id);
    if (!workspace || !extension?.runtimeExtensionId) {
      return { ok: false, reason: 'Extension is not loaded' };
    }
    if (input.target === 'popup') {
      const result = await openExtensionPopupById(input.id);
      if (result.ok) {
        extensionPopupWindow?.webContents.openDevTools({ mode: 'detach' });
      }
      return result;
    }

    const targetContents = findExtensionDebugWebContents(extension.runtimeExtensionId, input.target);
    if (!targetContents) {
      return { ok: false, reason: `${input.target} debug target is not available` };
    }
    targetContents.openDevTools({ mode: 'detach' });
    return { ok: true };
  });
  ipcMain.handle(IPC_CHANNELS.windowMinimize, () => {
    mainWindow?.minimize();
    return { ok: true };
  });
  ipcMain.handle(IPC_CHANNELS.windowToggleMaximize, () => {
    if (!mainWindow) {
      return { ok: false };
    }
    if (mainWindow.isMaximized()) {
      mainWindow.unmaximize();
    } else {
      mainWindow.maximize();
    }
    return { ok: true };
  });
  ipcMain.handle(IPC_CHANNELS.windowClose, (event, confirmed?: boolean) => {
    if (event.sender !== shellView?.webContents) return { ok: false };
    closeConfirmed = confirmed === true;
    mainWindow?.close();
    return { ok: true };
  });
  registerTestIpc({
    env: process.env,
    ipcMain,
    getWorkspace: () => workspaceStore?.load() ?? null,
    getViewBounds: () => latestContentBounds,
    getPartitionSummary: getTestPartitionSummary,
    sendActiveTabCtrlWheel: (direction) => ({ ok: tabViewManager?.sendCtrlWheelZoomActive(direction) ?? false }),
    sendActiveTabF12: () => ({ ok: tabViewManager?.sendF12Active() ?? false }),
    sendActiveTabDevToolsF12: () => ({ ok: tabViewManager?.sendF12ActiveDevTools() ?? false })
  });
}

async function getTestPartitionSummary(containerId: string) {
  const partition = getContainerPartition(containerId);
  const containerSession = session.fromPartition(partition);
  const cookies = await containerSession.cookies.get({});
  return {
    containerId,
    partition,
    cookieNames: [...new Set(cookies.map((cookie) => cookie.name))].sort(),
    storagePathAvailable: containerSession.getStoragePath() !== null
  };
}

function updateWorkspace(mutator: (workspace: WorkspaceState) => WorkspaceState): WorkspaceState | null {
  const workspace = workspaceStore?.load();
  if (!workspace || !workspaceStore) {
    return null;
  }
  const updated = mutator(workspace);
  return saveWorkspace(updated);
}

function saveWorkspace(workspace: WorkspaceState): WorkspaceState {
  const saved = markWorkspaceSaved(workspace);
  workspaceStore?.save(saved);
  syncRuntimeWorkspace(saved);
  emitWorkspaceChanged(saved);
  return saved;
}

type GlobalRefreshTabResult = {
  tab: WorkspaceState['tabs'][number];
  result: { ok: true } | { ok: false; reason: string };
};

function startGlobalRefresh(stopLoading: boolean): WorkspaceState | null {
  if (activeGlobalRefreshRun) {
    return workspaceStore?.load() ?? null;
  }
  const workspace = workspaceStore?.load();
  if (!workspace || !workspaceStore) {
    return null;
  }

  const refreshPlan = createGlobalRefreshPlan(workspace);
  const saved = saveWorkspace({
    ...workspace,
    globalRefresh: refreshPlan
  });
  const tabsToRefresh = workspace.tabs.map((tab) => ({ ...tab }));
  if (tabsToRefresh.length === 0) {
    return saved;
  }

  const run = runGlobalRefreshQueue(tabsToRefresh, stopLoading)
    .catch((error) => {
      console.error('Global refresh failed', error);
    })
    .finally(() => {
      activeGlobalRefreshRun = null;
    });
  activeGlobalRefreshRun = run;
  void run;

  return saved;
}

async function runGlobalRefreshQueue(tabsToRefresh: WorkspaceState['tabs'], stopLoading: boolean): Promise<void> {
  await delay(0);

  for (const plannedTab of tabsToRefresh) {
    const workspace = workspaceStore?.load();
    if (!workspace || !workspaceStore) {
      return;
    }
    if (workspace.globalRefresh?.running === false) {
      return;
    }

    const liveTab = workspace.tabs.find((tab) => tab.id === plannedTab.id);
    const item = refreshQueuedTab(liveTab ?? plannedTab, liveTab !== undefined, stopLoading);
    const latestWorkspace = workspaceStore.load();
    if (!latestWorkspace) {
      return;
    }
    const currentRefreshState = latestWorkspace.globalRefresh ?? createGlobalRefreshPlan(latestWorkspace);
    const saved = saveWorkspace({
      ...latestWorkspace,
      globalRefresh: markRefreshResult(currentRefreshState, item.tab, item.result)
    });

    if (saved.globalRefresh?.running) {
      await delay(globalRefreshStepDelayMs);
    }
  }
}

function refreshQueuedTab(tab: WorkspaceState['tabs'][number], tabStillExists: boolean, stopLoading: boolean): GlobalRefreshTabResult {
  if (!tabStillExists) {
    return { tab, result: { ok: false, reason: 'Tab no longer exists' } };
  }
  return tabViewManager?.refreshTab(tab, stopLoading) ?? { tab, result: { ok: false, reason: 'Tab view manager is unavailable' } };
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function persistTabRuntimeUpdate(tabId: string, update: TabRuntimeUpdate): void {
  const workspace = workspaceStore?.load();
  if (!workspace || !workspaceStore || !workspace.tabs.some((tab) => tab.id === tabId)) {
    return;
  }
  const { visitSucceeded, ...tabUpdate } = update;
  const tabUpdated = updateTabRuntimeState(workspace, tabId, tabUpdate);
  const updated = visitSucceeded
    ? recordSuccessfulUrlVisit(tabUpdated, { url: tabUpdate.url ?? '', title: tabUpdate.title })
    : tabUpdated;
  saveWorkspace(updated);
}

function persistTabDevToolsClosed(tabId: string): void {
  const workspace = workspaceStore?.load();
  if (!workspace || !workspaceStore) {
    return;
  }
  const tab = workspace.tabs.find((item) => item.id === tabId);
  if (!tab || !tab.devTools.open) {
    return;
  }

  const tabUpdated = updateTabDevTools(workspace, tabId, { open: false });
  const closedTab = tabUpdated.tabs.find((item) => item.id === tabId);
  const shouldMirrorContainer = closedTab && tabUpdated.activeTabByContainer[closedTab.containerId] === tabId;
  const updated =
    shouldMirrorContainer && closedTab
      ? updateContainerDevTools(tabUpdated, closedTab.containerId, closedTab.devTools)
      : tabUpdated;
  saveWorkspace(updated);
}

function updateViewportScaleFromWheel(tabId: string, direction: 'in' | 'out'): boolean {
  let changed = false;
  const updated = updateWorkspace((workspace) => {
    const tab = workspace.tabs.find((item) => item.id === tabId);
    if (!tab) {
      return workspace;
    }
    const container = workspace.containers.find((item) => item.id === tab.containerId);
    if (!container) {
      return workspace;
    }

    const delta = direction === 'in' ? viewportWheelZoomStep : -viewportWheelZoomStep;
    const nextScale = clampViewportWheelScale(container.viewport.scale + delta);
    if (nextScale === container.viewport.scale) {
      return workspace;
    }

    changed = true;
    return updateContainerViewport(workspace, container.id, { scale: nextScale });
  });
  return updated !== null && changed;
}

function toggleActiveDevToolsDock(dock: DevToolsDock): void {
  const updated = updateWorkspace((workspace) => {
    const activeTab = getActiveWorkspaceTab(workspace);
    if (activeTab.devTools.open) {
      return updateActiveTabDevTools(workspace, { open: false });
    }
    return updateActiveTabDevTools(workspace, { open: true, dock });
  });
  syncActiveDevToolsRuntime(updated);
}

function toggleActiveDevToolsDockFromShortcut(tabId: string, dock: DevToolsDock): void {
  if (!isActiveTabId(tabId)) {
    return;
  }
  const now = Date.now();
  if (
    lastDevToolsShortcut &&
    lastDevToolsShortcut.tabId === tabId &&
    lastDevToolsShortcut.dock === dock &&
    now - lastDevToolsShortcut.at < devToolsShortcutDedupMs
  ) {
    return;
  }
  lastDevToolsShortcut = { tabId, dock, at: now };
  toggleActiveDevToolsDock(dock);
}

function toggleActiveDevToolsDockFromFocusedShortcut(dock: DevToolsDock): void {
  if (!mainWindow) return;
  const workspace = workspaceStore?.load();
  const activeTab = workspace ? findActiveWorkspaceTab(workspace) : null;
  if (!activeTab) {
    return;
  }
  toggleActiveDevToolsDockFromShortcut(activeTab.id, dock);
}

function isActiveTabId(tabId: string): boolean {
  const workspace = workspaceStore?.load();
  if (!workspace?.activeContainerId) {
    return false;
  }
  return workspace.activeTabByContainer[workspace.activeContainerId] === tabId;
}

function getActiveWorkspaceTab(workspace: WorkspaceState): WorkspaceState['tabs'][number] {
  const activeTab = findActiveWorkspaceTab(workspace);
  if (!activeTab) {
    throw new Error('No active tab');
  }
  return activeTab;
}

function findActiveWorkspaceTab(workspace: WorkspaceState): WorkspaceState['tabs'][number] | null {
  if (!workspace.activeContainerId) {
    return null;
  }
  const activeTabId = workspace.activeTabByContainer[workspace.activeContainerId];
  return workspace.tabs.find((tab) => tab.id === activeTabId) ?? null;
}

function updateActiveTabDevTools(workspace: WorkspaceState, input: DevToolsUpdate): WorkspaceState {
  const activeTab = getActiveWorkspaceTab(workspace);
  const tabUpdated = updateTabDevTools(workspace, activeTab.id, input);
  const nextTab = tabUpdated.tabs.find((tab) => tab.id === activeTab.id)!;
  return updateContainerDevTools(tabUpdated, activeTab.containerId, nextTab.devTools);
}

function syncActiveDevToolsRuntime(workspace: WorkspaceState | null): void {
  const activeTab = workspace ? findActiveWorkspaceTab(workspace) : null;
  if (activeTab?.devTools.open) {
    tabViewManager?.openDevToolsActive(activeTab.devTools.dock);
  }
  if (activeTab && !activeTab.devTools.open) {
    tabViewManager?.closeDevToolsActive();
  }
}

function clampViewportWheelScale(scale: number): number {
  const clamped = Math.min(maxViewportWheelScale, Math.max(minViewportWheelScale, scale));
  return Math.round(clamped * 100) / 100;
}

function createContainerTabFromWindowOpen(containerId: string, url: string, openerId?: string): void {
  updateWorkspace((workspace) => createTab(workspace, containerId, url, Date.now(), openerId));
}

function syncRuntimeWorkspace(workspace: WorkspaceState): void {
  if (workspace.activeContainerId) void prepareContainer(workspace, workspace.activeContainerId);
  tabViewManager?.setWorkspace(workspace);
  syncViewStacking();
}

function syncViewStacking(): void {
  if (!mainWindow || !shellView) {
    return;
  }
  if (shellOverlayActive) {
    if (mainWindow.contentView.children.at(-1) !== shellView) {
      mainWindow.contentView.addChildView(shellView);
    }
    return;
  }
  tabViewManager?.bringActiveViewToFront();
}

function prepareContainer(workspace: WorkspaceState, id: string): Promise<void> {
  const existing = containerReady.get(id);
  if (existing) return existing;
  const container = workspace.containers.find(item => item.id === id);
  if (!container) throw new Error('找不到此容器');
  const containerSession = networks.watch(id);
  containerSession.setPermissionRequestHandler((page, permission, callback, details) => {
    if (page && (permission === 'media' || permission === 'display-capture')) networks.protectDocument(page, '页面已获媒体采集权限，保留至下次导航');
    recordSitePermission(id, getPermissionOrigin(details.requestingUrl), permission);
    callback(true);
  });
  containerSession.setPermissionCheckHandler((_webContents, permission, requestingOrigin, details) => {
    recordSitePermission(id, getPermissionOrigin(requestingOrigin || details.requestingUrl || details.securityOrigin || ''), permission);
    return true;
  });
  downloadManager?.watchContainer(id, containerSession);
  const extensions = workspace.extensions.filter(extension => isExtensionEnabledForContainer(extension, id));
  const ready = networks.restore(containerSession, container, workspace.networkProfiles).then(async () => {
    for (const extension of extensions) {
      await loadExtensionForContainers(extension, [container]).catch(() => undefined);
    }
  });
  containerReady.set(id, ready);
  return ready;
}

function recordSitePermission(containerId: string, origin: string, permission: string): void {
  const workspace = workspaceStore?.load();
  const container = workspace?.containers.find((item) => item.id === containerId);
  if (!workspace || !container || container.permissions.sitePermissions[origin]?.[permission] === 'allow') {
    return;
  }
  const updated = recordContainerSitePermission(workspace, containerId, origin, permission);
  saveWorkspace(updated);
}

function getPermissionOrigin(input: string): string {
  try {
    const url = new URL(input);
    return url.origin === 'null' ? input : url.origin;
  } catch {
    return input || 'unknown';
  }
}

function emitWorkspaceChanged(workspace: WorkspaceState): void {
  shellView?.webContents.send(IPC_EVENTS.stateChanged, workspace);
}

async function installExtension(source: 'zip' | 'unpacked', selectedPath?: string): Promise<WorkspaceState | null> {
  const path = selectedPath ?? await (source === 'zip' ? selectZipExtensionArchive() : selectUnpackedExtensionDirectory());
  const workspace = workspaceStore?.load();
  if (!path || !workspace) return workspace ?? null;

  const prepare = source === 'zip' ? prepareZipExtensionInstall : prepareUnpackedExtensionInstall;
  const prepared = prepare(path, join(app.getPath('userData'), 'extensions'), `e_${randomUUID()}`);
  const compatibilityRecord = createInitialCompatibilityRecord(prepared, Date.now());
  const runtimeExtensionId = await loadExtensionForContainers(
    { managedPath: prepared.managedPath, enabled: true, installScope: { type: 'all-containers' } },
    workspace.containers
  );
  return updateWorkspace((current) => createExtensionInstall(current, { ...prepared, runtimeExtensionId, compatibilityRecord }));
}

async function selectUnpackedExtensionDirectory(): Promise<string | null> {
  if (!mainWindow) {
    return null;
  }
  const result = await dialog.showOpenDialog(mainWindow, {
    title: '加载未打包的扩展程序',
    properties: ['openDirectory']
  });
  return result.canceled ? null : result.filePaths[0] ?? null;
}

async function selectZipExtensionArchive(): Promise<string | null> {
  if (process.env.MB_E2E === '1' && process.env.MB_FIXTURE_EXTENSION_ZIP) {
    return process.env.MB_FIXTURE_EXTENSION_ZIP;
  }
  if (!mainWindow) {
    return null;
  }
  const result = await dialog.showOpenDialog(mainWindow, {
    title: '导入 zip 扩展',
    properties: ['openFile'],
    filters: [{ name: 'Zip 扩展包', extensions: ['zip'] }]
  });
  return result.canceled ? null : result.filePaths[0] ?? null;
}

interface LoadableExtension {
  managedPath: string;
  runtimeExtensionId?: string;
  installScope: ExtensionInstallScope;
  enabled: boolean;
}

async function loadExtensionForContainers(extension: LoadableExtension, containers: WorkspaceState['containers']): Promise<string | undefined> {
  if (!extension.enabled) {
    return extension.runtimeExtensionId;
  }
  let runtimeExtensionId = extension.runtimeExtensionId;
  const scope = extension.installScope;
  for (const container of containers) {
    if (!containerReady.has(container.id)) continue;
    if (scope.type === 'selected-containers' && !scope.containerIds.includes(container.id)) continue;
    const containerSession = session.fromPartition(getContainerPartition(container.id));
    if (runtimeExtensionId && containerSession.extensions.getExtension(runtimeExtensionId)) {
      continue;
    }
    const loaded = await containerSession.extensions.loadExtension(extension.managedPath, { allowFileAccess: true });
    runtimeExtensionId = loaded.id;
  }
  return runtimeExtensionId;
}

function setExtensionRuntimeId(
  workspace: WorkspaceState,
  extensionId: string,
  runtimeExtensionId: string | undefined
): WorkspaceState {
  if (!runtimeExtensionId) {
    return workspace;
  }
  return {
    ...workspace,
    extensions: workspace.extensions.map((extension) =>
      extension.id === extensionId ? { ...extension, runtimeExtensionId, updatedAt: Date.now() } : extension
    )
  };
}

function unloadExtensionFromContainers(extension: ExtensionInstall, workspace: WorkspaceState): void {
  if (!extension.runtimeExtensionId) {
    return;
  }
  for (const container of workspace.containers) {
    if (!containerReady.has(container.id)) continue;
    const containerSession = session.fromPartition(getContainerPartition(container.id));
    if (containerSession.extensions.getExtension(extension.runtimeExtensionId)) {
      containerSession.extensions.removeExtension(extension.runtimeExtensionId);
    }
  }
}

async function openExtensionPopupById(extensionId: string): Promise<{ ok: boolean; reason?: string }> {
  const workspace = workspaceStore?.load();
  if (!workspace || !mainWindow) {
    return { ok: false, reason: 'Workspace or main window unavailable' };
  }
  const extension = workspace.extensions.find((item) => item.id === extensionId);
  if (!extension?.enabled || !extension.runtimeExtensionId || !extension.action?.defaultPopup) {
    return { ok: false, reason: 'Extension has no active popup' };
  }
  if (!workspace.activeContainerId || !isExtensionEnabledForContainer(extension, workspace.activeContainerId)) {
    return { ok: false, reason: 'Extension is not enabled for the active container' };
  }

  await prepareContainer(workspace, workspace.activeContainerId);
  if (!mainWindow || workspaceStore?.load().activeContainerId !== workspace.activeContainerId) {
    return { ok: false, reason: 'Active container changed' };
  }
  const popupUrl = new URL(extension.action.defaultPopup, `chrome-extension://${extension.runtimeExtensionId}/`).toString();
  extensionPopupWindow?.close();
  const windowBounds = mainWindow.getBounds();
  extensionPopupWindow = new BrowserWindow({
    width: 360,
    height: 520,
    x: Math.max(windowBounds.x, windowBounds.x + windowBounds.width - 390),
    y: windowBounds.y + 84,
    frame: false,
    resizable: false,
    skipTaskbar: true,
    show: false,
    title: extension.action.defaultTitle ?? extension.name,
    webPreferences: {
      partition: getContainerPartition(workspace.activeContainerId),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  extensionPopupWindow.on('closed', () => {
    extensionPopupWindow = null;
  });
  await extensionPopupWindow.loadURL(popupUrl);
  extensionPopupWindow.show();
  return { ok: true };
}

function isExtensionEnabledForContainer(extension: ExtensionInstall, containerId: string): boolean {
  return (
    extension.enabled &&
    (extension.installScope.type === 'all-containers' || extension.installScope.containerIds.includes(containerId))
  );
}

function buildExtensionDetails(extension: ExtensionInstall): ExtensionDetails {
  return {
    ...extension,
    debugTargets: buildExtensionDebugTargets(extension)
  };
}

function buildExtensionDebugTargets(extension: ExtensionInstall): ExtensionDebugTarget[] {
  return [
    {
      type: 'service-worker',
      title: 'Service Worker',
      available: Boolean(extension.runtimeExtensionId && extension.manifestVersion === 3)
    },
    {
      type: 'background',
      title: 'Background Page',
      available: Boolean(extension.runtimeExtensionId && extension.manifestVersion && extension.manifestVersion < 3)
    },
    {
      type: 'popup',
      title: 'Action Popup',
      available: Boolean(extension.runtimeExtensionId && extension.action?.defaultPopup)
    }
  ];
}

function findExtensionDebugWebContents(
  runtimeExtensionId: string,
  target: Exclude<ExtensionDebugTargetType, 'popup'>
): WebContents | null {
  const urlPrefix = `chrome-extension://${runtimeExtensionId}/`;
  return (
    electronWebContents.getAllWebContents().find((contents) => {
      const url = contents.getURL();
      if (!url.startsWith(urlPrefix)) {
        return false;
      }
      if (target === 'background') {
        return url.includes('_generated_background_page') || url.includes('background');
      }
      return url.includes('service_worker') || url.includes('background');
    }) ?? null
  );
}

function createInitialCompatibilityRecord(
  input: CreateExtensionInstallInput,
  now: number
): ExtensionCompatibilityRecord | undefined {
  if (!/bitwarden/i.test(input.name)) {
    return undefined;
  }
  const isTargetVersion = input.version === '2026.6.1';
  const failedScenarios: ExtensionCompatibilityRecord['failedScenarios'] = isTargetVersion
    ? [
        {
          scenario: 'vault account login, unlock, and form fill with real vault data',
          symptom:
            'Bitwarden 2026.6.1 imports, opens the popup, and renders the intro/login UI, but the automated suite does not have a controlled company test vault credential for real login, unlock, and autofill proof.',
          impact: 'vault login, unlock, and autofill cannot be marked supported until an internal test vault completes the credential flow and fills a fixture login page.',
          workaround:
            'provide an internal Bitwarden test account through secure test secrets, then extend E2E-048 to log in, unlock after restart, and fill the fixture login page'
        }
      ]
    : [
        {
          scenario: 'version gate',
          symptom: `expected Bitwarden 2026.6.1 but imported ${input.version}`,
          impact: 'the current acceptance target is not the imported extension version',
          workaround: 'provide Bitwarden Password Manager 2026.6.1 through MB_BITWARDEN_EXTENSION_PATH'
        }
      ];

  return {
    extensionName: input.name,
    requestedVersion: '2026.6.1',
    testedVersion: input.version,
    testedAt: now,
    result: isTargetVersion ? 'partial' : 'blocked',
    testedElectronVersion: process.versions.electron ?? 'unknown',
    testedChromiumVersion: process.versions.chrome ?? 'unknown',
    installSource: input.sourceType,
    passedScenarios: createInitialBitwardenPassedScenarios(),
    failedScenarios,
    notes: 'Compatibility records must not include vault data, passwords, recovery keys, or page business data.'
  };
}

function createInitialBitwardenPassedScenarios(): string[] {
  return [
    'localized manifest parsed',
    'managed directory import with permission grants recorded',
    'MV3 popup session memory port compatibility provided',
    'popup intro and login entry UI rendered'
  ];
}

function nextContainerColor(index: number): string {
  const colors = ['#178EA6', '#ff6a00', '#9c27ff', '#f5222d', '#f6ad00', '#16a34a', '#2563eb', '#7c3aed'];
  return colors[index % colors.length];
}

function getActiveTab(workspace: WorkspaceState) {
  if (!workspace.activeContainerId) {
    throw new Error('No active container');
  }
  const activeTabId = workspace.activeTabByContainer[workspace.activeContainerId];
  const activeTab = workspace.tabs.find((tab) => tab.id === activeTabId);
  if (!activeTab) {
    throw new Error('No active tab');
  }
  return activeTab;
}

if (app.requestSingleInstanceLock()) {
  void app.whenReady().then(() => startApplication());
} else {
  app.quit();
}

async function startApplication(): Promise<void> {
  startupPassword = new StartupPassword(app.getPath('userData'));
  networks = new ContainerNetwork(join(app.getPath('userData'), 'network-secrets'), (issues) => {
    shellView?.webContents.send(IPC_EVENTS.networkIssuesChanged, issues);
  });
  app.on('login', (event, contents, _details, authInfo, callback) => {
    const auth = networks.credentials(contents?.session, authInfo);
    if (auth) { event.preventDefault(); callback(auth.username, auth.password); }
  });
  app.once('will-quit', () => networks.close());
  downloadManager = new DownloadManager({
    getDownloadsDirectory: () => app.getPath('downloads'),
    onUpdated: (items) => shellView?.webContents.send(IPC_EVENTS.downloadUpdated, items)
  });
  contentIpc.on(IPC_CHANNELS.contentBrowserCommand, (event, command: BrowserCommand) => {
    const tabId = tabViewManager?.getTabIdForWebContentsId(event.sender.id);
    if (!tabId || !isActiveTabId(tabId)) return;
    if (command === 'address' || command === 'searchContainers' || command === 'bookmark') {
      shellView?.webContents.focus();
    }
    shellView?.webContents.send(IPC_EVENTS.browserCommand, command);
  });
  contentIpc.on(IPC_CHANNELS.devtoolsContentShortcut, (event) => {
    const tabId = tabViewManager?.getTabIdForWebContentsId(event.sender.id);
    if (tabId) toggleActiveDevToolsDockFromShortcut(tabId, 'right');
    else if (mainWindow) toggleActiveDevToolsDock('right');
  });
  installApplicationMenu();
  app.on('second-instance', openApplication);
  app.on('activate', openApplication);
  openApplication();
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('will-quit', unregisterFocusedWindowShortcuts);
