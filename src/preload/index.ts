import { contextBridge, ipcRenderer } from 'electron';
import type { IpcRendererEvent } from 'electron';
import type { UpdateStatus } from '../shared/update';
import type { BrowserCommand } from '../shared/browserShortcuts';
import type { NetworkSelection, NetworkChange, NetworkSettingsInput, SshKey, NetworkTestResult, ExitInfo } from '../shared/network';
import type { ViewBounds } from '../main/browser/bounds';
import type { TestPartitionSummary, TestStateSnapshot } from '../main/ipc/testIpc';
import type {
  DevToolsUpdate,
  DownloadItemState,
  ExtensionDebugTargetType,
  ExtensionDetails,
  ExtensionInstallScope,
  SleepMarker,
  SleepStatus,
  UiPreferencesUpdate,
  ViewportUpdate,
  WorkspaceState
} from '../shared/types';
import { IPC_CHANNELS, IPC_EVENTS, TEST_IPC_CHANNELS } from '../shared/ipcChannels';

type E2ETestApi = {
  testGetStateSnapshot?: () => Promise<TestStateSnapshot | null>;
  testGetPartitionSummary?: (input: { containerId: string }) => Promise<TestPartitionSummary>;
  testSendActiveTabCtrlWheel?: (input: { direction: 'in' | 'out' }) => Promise<{ ok: boolean }>;
  testSendActiveTabF12?: () => Promise<{ ok: boolean }>;
  testSendActiveTabDevToolsF12?: () => Promise<{ ok: boolean }>;
};

const api = {
  updateStatus: (): Promise<UpdateStatus> => ipcRenderer.invoke(IPC_CHANNELS.updateStatus),
  checkForUpdates: (): Promise<void> => ipcRenderer.invoke(IPC_CHANNELS.updateCheck),
  downloadUpdate: (): Promise<void> => ipcRenderer.invoke(IPC_CHANNELS.updateDownload),
  installUpdate: (): Promise<void> => ipcRenderer.invoke(IPC_CHANNELS.updateInstall),
  onUpdateChanged: (callback: (status: UpdateStatus) => void) => {
    const listener = (_event: IpcRendererEvent, status: UpdateStatus) => callback(status);
    ipcRenderer.on(IPC_EVENTS.updateChanged, listener);
    return () => { ipcRenderer.off(IPC_EVENTS.updateChanged, listener); };
  },
  passwordEnabled: (): Promise<boolean> => ipcRenderer.invoke(IPC_CHANNELS.passwordEnabled),
  changePassword: (current: string, replacement: string | null): Promise<string | null> =>
    ipcRenderer.invoke(IPC_CHANNELS.passwordChange, current, replacement),
  listSshKeys: (): Promise<SshKey[]> => ipcRenderer.invoke(IPC_CHANNELS.sshKeys, { action: 'list' }),
  importSshKey: async (name: string, file: File, passphrase: string): Promise<SshKey[]> => {
    if (file.size > 256 * 1024) throw new Error('请选择 256 KB 以内的 SSH 私钥文件');
    return ipcRenderer.invoke(IPC_CHANNELS.sshKeys, { action: 'import', name, bytes: new Uint8Array(await file.arrayBuffer()), passphrase });
  },
  renameSshKey: (id: string, name: string): Promise<SshKey[]> => ipcRenderer.invoke(IPC_CHANNELS.sshKeys, { action: 'rename', id, name }),
  removeSshKey: (id: string): Promise<SshKey[]> => ipcRenderer.invoke(IPC_CHANNELS.sshKeys, { action: 'remove', id }),
  sshFingerprint: (host: string, port: number): Promise<string> => ipcRenderer.invoke(IPC_CHANNELS.sshFingerprint, host, port),
  testNetwork: (input: NetworkSettingsInput, id?: string | { containerId: string }): Promise<NetworkTestResult> => ipcRenderer.invoke(IPC_CHANNELS.networkTest, input, id),
  profileExits: (): Promise<Record<string, ExitInfo>> => ipcRenderer.invoke(IPC_CHANNELS.profileExits),
  changeNetworkProfile: (change: NetworkChange): Promise<WorkspaceState> => ipcRenderer.invoke(IPC_CHANNELS.networkChange, change),
  updateNetwork: (id: string, input: NetworkSelection): Promise<WorkspaceState> => ipcRenderer.invoke(IPC_CHANNELS.networkUpdate, id, input),
  networkIssues: (): Promise<Record<string, string>> => ipcRenderer.invoke(IPC_CHANNELS.networkIssues),
  onNetworkIssuesChanged: (callback: (issues: Record<string, string>) => void): (() => void) => {
    const listener = (_event: IpcRendererEvent, issues: Record<string, string>) => callback(issues);
    ipcRenderer.on(IPC_EVENTS.networkIssuesChanged, listener);
    return () => ipcRenderer.off(IPC_EVENTS.networkIssuesChanged, listener);
  },
  networkStatus: (id: string): Promise<string | undefined> => ipcRenderer.invoke(IPC_CHANNELS.networkStatus, id),
  networkExitIp: (id: string, refresh = false): Promise<string | undefined> => ipcRenderer.invoke(IPC_CHANNELS.networkExitIp, id, refresh),
  stateGet: (): Promise<WorkspaceState> => ipcRenderer.invoke(IPC_CHANNELS.stateGet),
  layoutSetContentBounds: (bounds: ViewBounds): Promise<{ ok: boolean }> =>
    ipcRenderer.invoke(IPC_CHANNELS.layoutSetContentBounds, bounds),
  layoutSetShellOverlay: (active: boolean): Promise<{ ok: boolean }> =>
    ipcRenderer.invoke(IPC_CHANNELS.layoutSetShellOverlay, { active }),
  createGroup: (name?: string): Promise<WorkspaceState | null> => ipcRenderer.invoke(IPC_CHANNELS.groupCreate, { name }),
  renameGroup: (id: string, name: string): Promise<WorkspaceState | null> =>
    ipcRenderer.invoke(IPC_CHANNELS.groupRename, { id, name }),
  setGroupCollapsed: (id: string, collapsed: boolean): Promise<WorkspaceState | null> =>
    ipcRenderer.invoke(IPC_CHANNELS.groupSetCollapsed, { id, collapsed }),
  deleteGroup: (id: string): Promise<WorkspaceState | null> => ipcRenderer.invoke(IPC_CHANNELS.groupDelete, { id }),
  reorderGroups: (orderedIds: string[]): Promise<WorkspaceState | null> =>
    ipcRenderer.invoke(IPC_CHANNELS.groupReorder, { orderedIds }),
  createContainer: (input: { groupId: string; name?: string; color?: string }): Promise<WorkspaceState | null> =>
    ipcRenderer.invoke(IPC_CHANNELS.containerCreate, input),
  renameContainer: (id: string, name: string): Promise<WorkspaceState | null> =>
    ipcRenderer.invoke(IPC_CHANNELS.containerRename, { id, name }),
  updateContainerNotes: (id: string, note: string): Promise<WorkspaceState | null> =>
    ipcRenderer.invoke(IPC_CHANNELS.containerUpdateNotes, { id, note }),
  activateContainer: (id: string): Promise<WorkspaceState | null> => ipcRenderer.invoke(IPC_CHANNELS.containerActivate, { id }),
  containerSleep: (id: string, action: 'sleep' | 'wake' | 'status'): Promise<SleepStatus> =>
    ipcRenderer.invoke(IPC_CHANNELS.containerSleep, id, action),
  sleepMarkers: (): Promise<Record<string, SleepMarker>> => ipcRenderer.invoke(IPC_CHANNELS.sleepMarkers),
  onSleepChanged: (callback: (markers: Record<string, SleepMarker>) => void): (() => void) => {
    const listener = (_event: IpcRendererEvent, markers: Record<string, SleepMarker>) => callback(markers);
    ipcRenderer.on(IPC_EVENTS.sleepChanged, listener);
    return () => ipcRenderer.off(IPC_EVENTS.sleepChanged, listener);
  },
  moveContainerToGroup: (id: string, groupId: string): Promise<WorkspaceState | null> =>
    ipcRenderer.invoke(IPC_CHANNELS.containerMoveToGroup, { id, groupId }),
  reorderContainers: (groupId: string, orderedIds: string[]): Promise<WorkspaceState | null> =>
    ipcRenderer.invoke(IPC_CHANNELS.containerReorder, { groupId, orderedIds }),
  clearContainerData: (id: string): Promise<WorkspaceState | null> =>
    ipcRenderer.invoke(IPC_CHANNELS.containerClearData, { id }),
  deleteContainer: (id: string): Promise<WorkspaceState | null> => ipcRenderer.invoke(IPC_CHANNELS.containerDelete, { id }),
  updateActiveViewport: (input: ViewportUpdate): Promise<WorkspaceState | null> =>
    ipcRenderer.invoke(IPC_CHANNELS.viewportUpdateActive, input),
  updateUiPreferences: (input: UiPreferencesUpdate): Promise<WorkspaceState | null> =>
    ipcRenderer.invoke(IPC_CHANNELS.uiUpdatePreferences, input),
  refreshAllTabs: (): Promise<WorkspaceState | null> =>
    ipcRenderer.invoke(IPC_CHANNELS.workspaceRefreshAllTabs, { stopLoading: true }),
  createActiveBookmark: (): Promise<WorkspaceState | null> => ipcRenderer.invoke(IPC_CHANNELS.bookmarkCreateActive),
  createBookmark: (input: { containerId?: string; title: string; url: string; favicon?: string }): Promise<WorkspaceState | null> =>
    ipcRenderer.invoke(IPC_CHANNELS.bookmarkCreate, input),
  updateBookmark: (
    id: string,
    input: { title?: string; url?: string; favicon?: string | null }
  ): Promise<WorkspaceState | null> => ipcRenderer.invoke(IPC_CHANNELS.bookmarkUpdate, { id, ...input }),
  deleteBookmark: (id: string): Promise<WorkspaceState | null> => ipcRenderer.invoke(IPC_CHANNELS.bookmarkDelete, { id }),
  openBookmark: (id: string, containerId?: string, newTab = false): Promise<WorkspaceState | null> =>
    ipcRenderer.invoke(IPC_CHANNELS.bookmarkOpen, { id, containerId, newTab }),
  createActiveTab: (url?: string): Promise<WorkspaceState | null> => ipcRenderer.invoke(IPC_CHANNELS.tabCreateActive, { url }),
  activateTab: (id: string): Promise<WorkspaceState | null> => ipcRenderer.invoke(IPC_CHANNELS.tabActivate, { id }),
  closeTab: (id: string): Promise<WorkspaceState | null> => ipcRenderer.invoke(IPC_CHANNELS.tabClose, { id }),
  navigateActiveTab: (input: string): Promise<WorkspaceState | null> => ipcRenderer.invoke(IPC_CHANNELS.tabNavigateActive, input),
  reloadActiveTab: (): Promise<{ ok: boolean }> => ipcRenderer.invoke(IPC_CHANNELS.tabReloadActive),
  stopActiveTab: (): Promise<{ ok: boolean }> => ipcRenderer.invoke(IPC_CHANNELS.tabStopActive),
  navigateBackActiveTab: (): Promise<{ ok: boolean }> => ipcRenderer.invoke(IPC_CHANNELS.tabNavigateBackActive),
  navigateForwardActiveTab: (): Promise<{ ok: boolean }> => ipcRenderer.invoke(IPC_CHANNELS.tabNavigateForwardActive),
  setActiveDevTools: (input: DevToolsUpdate): Promise<WorkspaceState | null> =>
    ipcRenderer.invoke(IPC_CHANNELS.devtoolsSetActive, input),
  toggleActiveDevTools: (): Promise<WorkspaceState | null> => ipcRenderer.invoke(IPC_CHANNELS.devtoolsToggleActive),
  listDownloads: (): Promise<DownloadItemState[]> => ipcRenderer.invoke(IPC_CHANNELS.downloadList),
  openDownload: (id: string): Promise<{ ok: boolean }> => ipcRenderer.invoke(IPC_CHANNELS.downloadOpen, { id }),
  showDownloadInFolder: (id: string): Promise<{ ok: boolean }> => ipcRenderer.invoke(IPC_CHANNELS.downloadShowInFolder, { id }),
  cancelDownload: (id: string): Promise<{ ok: boolean }> => ipcRenderer.invoke(IPC_CHANNELS.downloadCancel, { id }),
  installUnpackedExtension: (input?: { path?: string }): Promise<WorkspaceState | null> =>
    ipcRenderer.invoke(IPC_CHANNELS.extensionInstallUnpacked, input),
  installZipExtension: (input?: { path?: string }): Promise<WorkspaceState | null> =>
    ipcRenderer.invoke(IPC_CHANNELS.extensionInstallZip, input),
  setExtensionEnabled: (id: string, enabled: boolean): Promise<WorkspaceState | null> =>
    ipcRenderer.invoke(IPC_CHANNELS.extensionSetEnabled, { id, enabled }),
  setExtensionPinned: (id: string, pinned: boolean): Promise<WorkspaceState | null> =>
    ipcRenderer.invoke(IPC_CHANNELS.extensionSetPinned, { id, pinned }),
  setExtensionScope: (id: string, scope: ExtensionInstallScope): Promise<WorkspaceState | null> =>
    ipcRenderer.invoke(IPC_CHANNELS.extensionSetScope, { id, scope }),
  getExtensionDetails: (id: string): Promise<ExtensionDetails | null> =>
    ipcRenderer.invoke(IPC_CHANNELS.extensionGetDetails, { id }),
  reloadExtensions: (): Promise<{
    workspace: WorkspaceState | null;
    reloaded: string[];
    failed: Array<{ id: string; name: string; reason: string }>;
  }> => ipcRenderer.invoke(IPC_CHANNELS.extensionReloadAll),
  removeExtension: (id: string): Promise<WorkspaceState | null> => ipcRenderer.invoke(IPC_CHANNELS.extensionRemove, { id }),
  openExtensionPopup: (id: string): Promise<{ ok: boolean }> => ipcRenderer.invoke(IPC_CHANNELS.extensionOpenPopup, { id }),
  openExtensionDebugTarget: (
    id: string,
    target: ExtensionDebugTargetType
  ): Promise<{ ok: boolean; reason?: string }> => ipcRenderer.invoke(IPC_CHANNELS.extensionOpenDebugTarget, { id, target }),
  onDownloadsUpdated: (callback: (items: DownloadItemState[]) => void): (() => void) => {
    const listener = (_event: IpcRendererEvent, items: DownloadItemState[]): void => callback(items);
    ipcRenderer.on(IPC_EVENTS.downloadUpdated, listener);
    return () => ipcRenderer.off(IPC_EVENTS.downloadUpdated, listener);
  },
  onStateChanged: (callback: (state: WorkspaceState) => void): (() => void) => {
    const listener = (_event: IpcRendererEvent, state: WorkspaceState): void => callback(state);
    ipcRenderer.on(IPC_EVENTS.stateChanged, listener);
    return () => ipcRenderer.off(IPC_EVENTS.stateChanged, listener);
  },
  onContentFocused: (callback: () => void): (() => void) => {
    const listener = (): void => callback();
    ipcRenderer.on(IPC_EVENTS.contentFocused, listener);
    return () => ipcRenderer.off(IPC_EVENTS.contentFocused, listener);
  },
  onBrowserCommand: (callback: (command: BrowserCommand) => void): (() => void) => {
    const listener = (_event: IpcRendererEvent, command: BrowserCommand) => callback(command);
    ipcRenderer.on(IPC_EVENTS.browserCommand, listener);
    return () => ipcRenderer.off(IPC_EVENTS.browserCommand, listener);
  },
  minimizeWindow: (): Promise<{ ok: boolean }> => ipcRenderer.invoke(IPC_CHANNELS.windowMinimize),
  toggleMaximizeWindow: (): Promise<{ ok: boolean }> => ipcRenderer.invoke(IPC_CHANNELS.windowToggleMaximize),
  onCloseRequested: (callback: () => void): (() => void) => {
    const listener = () => callback();
    ipcRenderer.on(IPC_EVENTS.windowCloseRequested, listener);
    return () => ipcRenderer.off(IPC_EVENTS.windowCloseRequested, listener);
  },
  confirmWindowClose: (): Promise<{ ok: boolean }> => ipcRenderer.invoke(IPC_CHANNELS.windowClose, true),
  closeWindow: (): Promise<{ ok: boolean }> => ipcRenderer.invoke(IPC_CHANNELS.windowClose)
};

const exposedApi: typeof api & E2ETestApi =
  process.env.MB_E2E === '1'
    ? {
        ...api,
        testGetStateSnapshot: (): Promise<TestStateSnapshot | null> => ipcRenderer.invoke(TEST_IPC_CHANNELS.getStateSnapshot),
        testGetPartitionSummary: (input: { containerId: string }): Promise<TestPartitionSummary> =>
          ipcRenderer.invoke(TEST_IPC_CHANNELS.getPartitionSummary, input),
        testSendActiveTabCtrlWheel: (input: { direction: 'in' | 'out' }): Promise<{ ok: boolean }> =>
          ipcRenderer.invoke(TEST_IPC_CHANNELS.sendActiveTabCtrlWheel, input),
        testSendActiveTabF12: (): Promise<{ ok: boolean }> => ipcRenderer.invoke(TEST_IPC_CHANNELS.sendActiveTabF12),
        testSendActiveTabDevToolsF12: (): Promise<{ ok: boolean }> =>
          ipcRenderer.invoke(TEST_IPC_CHANNELS.sendActiveTabDevToolsF12)
      }
    : api;

const lockApi = {
  unlock: (password: string): Promise<string | null> => ipcRenderer.invoke(IPC_CHANNELS.passwordUnlock, password),
  close: () => ipcRenderer.invoke(IPC_CHANNELS.windowClose)
};
export type StartupLockApi = typeof lockApi;

if (process.argv.includes('--mb-locked')) {
  contextBridge.exposeInMainWorld('startupLock', lockApi);
} else {
  contextBridge.exposeInMainWorld('multiBrowser', exposedApi);
  if (process.platform === 'win32') {
    const observer = new PerformanceObserver(entries => {
      if (!entries.getEntriesByName('first-contentful-paint').length) return;
      observer.disconnect();
      ipcRenderer.send(IPC_CHANNELS.shellPainted);
    });
    observer.observe({ type: 'paint', buffered: true });
  }
}

export type MultiBrowserApi = typeof exposedApi;
