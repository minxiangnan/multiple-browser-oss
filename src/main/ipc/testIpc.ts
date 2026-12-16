import { getContainerPartition, type WorkspaceState } from '../domain/workspace';
import type { ViewBounds } from '../browser/bounds';
import { TEST_IPC_CHANNELS } from '../../shared/ipcChannels';

export interface TestIpcMain {
  handle(channel: string, handler: (event?: unknown, input?: unknown) => unknown): void;
}

export interface TestPartitionSummary {
  containerId: string;
  partition: string;
  cookieNames: string[];
  storagePathAvailable: boolean;
}

export type TestPartitionSummaryProvider = (containerId: string) => Promise<TestPartitionSummary> | TestPartitionSummary;
export type TestCtrlWheelDirection = 'in' | 'out';
export type TestActiveTabCtrlWheelSender = (
  direction: TestCtrlWheelDirection
) => Promise<{ ok: boolean }> | { ok: boolean };
export type TestActiveTabF12Sender = () => Promise<{ ok: boolean }> | { ok: boolean };
export type TestActiveTabDevToolsF12Sender = () => Promise<{ ok: boolean }> | { ok: boolean };

export interface TestIpcRegistrationOptions {
  env: NodeJS.ProcessEnv;
  ipcMain: TestIpcMain;
  getWorkspace: () => WorkspaceState | null;
  getViewBounds: () => ViewBounds | null;
  getPartitionSummary?: TestPartitionSummaryProvider;
  sendActiveTabCtrlWheel?: TestActiveTabCtrlWheelSender;
  sendActiveTabF12?: TestActiveTabF12Sender;
  sendActiveTabDevToolsF12?: TestActiveTabDevToolsF12Sender;
}

export interface TestStateSnapshot {
  activeContainerId: WorkspaceState['activeContainerId'];
  activeTabByContainer: WorkspaceState['activeTabByContainer'];
  viewBounds: ViewBounds | null;
  groups: Array<Pick<WorkspaceState['groups'][number], 'id' | 'name' | 'order' | 'collapsed'>>;
  containers: Array<{
    id: string;
    groupId: string;
    name: string;
    color: string;
    order: number;
    note?: string;
    partition: string;
    viewport: WorkspaceState['containers'][number]['viewport'];
    devTools: WorkspaceState['containers'][number]['devTools'];
  }>;
  tabs: Array<
    Pick<WorkspaceState['tabs'][number], 'id' | 'containerId' | 'url' | 'title' | 'isLoading' | 'navigation' | 'devTools' | 'lastError'>
  >;
  bookmarks: Array<Pick<WorkspaceState['bookmarks'][number], 'id' | 'title' | 'url'>>;
  urlHistory: Array<Pick<WorkspaceState['urlHistory'][number], 'id' | 'url' | 'title' | 'visitCount' | 'lastVisitedAt'>>;
  extensions: Array<{
    id: string;
    runtimeExtensionId?: string;
    name: string;
    version: string;
    enabled: boolean;
    pinned: boolean;
    sourceType: WorkspaceState['extensions'][number]['sourceType'];
    installScope: WorkspaceState['extensions'][number]['installScope'];
    grantedPermissions: string[];
    grantedHostPermissions: string[];
    compatibility: WorkspaceState['extensions'][number]['compatibility'];
  }>;
  ui: WorkspaceState['ui'];
  globalRefresh: WorkspaceState['globalRefresh'];
}

export function registerTestIpc(options: TestIpcRegistrationOptions): boolean {
  if (options.env.MB_E2E !== '1') {
    return false;
  }

  options.ipcMain.handle(TEST_IPC_CHANNELS.getStateSnapshot, () => {
    const workspace = options.getWorkspace();
    if (!workspace) {
      return null;
    }
    return createTestStateSnapshot(workspace, options.getViewBounds());
  });
  if (options.getPartitionSummary) {
    options.ipcMain.handle(TEST_IPC_CHANNELS.getPartitionSummary, (_event, input) => {
      const containerId = parseContainerIdInput(input);
      return options.getPartitionSummary?.(containerId) ?? null;
    });
  }
  if (options.sendActiveTabCtrlWheel) {
    options.ipcMain.handle(TEST_IPC_CHANNELS.sendActiveTabCtrlWheel, (_event, input) => {
      return options.sendActiveTabCtrlWheel?.(parseCtrlWheelDirectionInput(input)) ?? { ok: false };
    });
  }
  if (options.sendActiveTabF12) {
    options.ipcMain.handle(TEST_IPC_CHANNELS.sendActiveTabF12, () => {
      return options.sendActiveTabF12?.() ?? { ok: false };
    });
  }
  if (options.sendActiveTabDevToolsF12) {
    options.ipcMain.handle(TEST_IPC_CHANNELS.sendActiveTabDevToolsF12, () => {
      return options.sendActiveTabDevToolsF12?.() ?? { ok: false };
    });
  }
  return true;
}

function parseContainerIdInput(input: unknown): string {
  if (!input || typeof input !== 'object' || typeof (input as { containerId?: unknown }).containerId !== 'string') {
    throw new Error('containerId is required');
  }
  return (input as { containerId: string }).containerId;
}

function parseCtrlWheelDirectionInput(input: unknown): TestCtrlWheelDirection {
  const direction = input && typeof input === 'object' ? (input as { direction?: unknown }).direction : null;
  if (direction !== 'in' && direction !== 'out') {
    throw new Error('direction must be in or out');
  }
  return direction;
}

export function createTestStateSnapshot(workspace: WorkspaceState, viewBounds: ViewBounds | null): TestStateSnapshot {
  return {
    activeContainerId: workspace.activeContainerId,
    activeTabByContainer: { ...workspace.activeTabByContainer },
    viewBounds: viewBounds ? { ...viewBounds } : null,
    groups: workspace.groups.map((group) => ({
      id: group.id,
      name: group.name,
      order: group.order,
      collapsed: group.collapsed
    })),
    containers: workspace.containers.map((container) => ({
      id: container.id,
      groupId: container.groupId,
      name: container.name,
      color: container.color,
      order: container.order,
      note: container.note,
      partition: getContainerPartition(container.id),
      viewport: { ...container.viewport },
      devTools: { ...container.devTools }
    })),
    tabs: workspace.tabs.map((tab) => ({
      id: tab.id,
      containerId: tab.containerId,
      url: tab.url,
      title: tab.title,
      isLoading: tab.isLoading,
      devTools: { ...tab.devTools },
      lastError: tab.lastError,
      navigation: { ...tab.navigation }
    })),
    bookmarks: workspace.bookmarks.map((bookmark) => ({
      id: bookmark.id,
      title: bookmark.title,
      url: bookmark.url
    })),
    urlHistory: workspace.urlHistory.map((entry) => ({
      id: entry.id,
      url: entry.url,
      title: entry.title,
      visitCount: entry.visitCount,
      lastVisitedAt: entry.lastVisitedAt
    })),
    extensions: workspace.extensions.map((extension) => ({
      id: extension.id,
      ...(extension.runtimeExtensionId ? { runtimeExtensionId: extension.runtimeExtensionId } : {}),
      name: extension.name,
      version: extension.version,
      enabled: extension.enabled,
      pinned: extension.pinned,
      sourceType: extension.sourceType,
      installScope: { ...extension.installScope },
      grantedPermissions: [...extension.grantedPermissions],
      grantedHostPermissions: [...extension.grantedHostPermissions],
      compatibility: extension.compatibility
    })),
    ui: { ...workspace.ui },
    globalRefresh: workspace.globalRefresh ? { ...workspace.globalRefresh } : null
  };
}
