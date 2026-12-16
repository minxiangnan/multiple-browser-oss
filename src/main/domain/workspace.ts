import { DEFAULT_HOME_URL } from '../../shared/home';
import { sleepMinutes } from '../../shared/types';
import { DEFAULT_VIEWPORT_CONFIG } from '../../shared/viewportPresets';
import type {
  Bookmark,
  Container,
  ContainerGroup,
  ContainerPermissionState,
  CreateExtensionInstallInput,
  DevToolsConfig,
  DevToolsDock,
  DevToolsUpdate,
  DownloadItemState,
  ExtensionAction,
  ExtensionCompatibilityFailure,
  ExtensionCompatibilityRecord,
  ExtensionCompatibilityStatus,
  ExtensionDebugTarget,
  ExtensionDebugTargetType,
  ExtensionDetails,
  ExtensionInstall,
  ExtensionInstallScope,
  GlobalRefreshState,
  NavigationState,
  Tab,
  TabRuntimeUpdate,
  UiPreferences,
  UiPreferencesUpdate,
  UrlHistoryEntry,
  ViewportConfig,
  ViewportUpdate,
  WorkspaceRestoreSnapshot,
  WorkspaceState
} from '../../shared/types';
export type {
  Bookmark,
  Container,
  ContainerGroup,
  ContainerPermissionState,
  CreateExtensionInstallInput,
  DevToolsConfig,
  DevToolsDock,
  DevToolsUpdate,
  DownloadItemState,
  ExtensionAction,
  ExtensionCompatibilityFailure,
  ExtensionCompatibilityRecord,
  ExtensionCompatibilityStatus,
  ExtensionDebugTarget,
  ExtensionDebugTargetType,
  ExtensionDetails,
  ExtensionInstall,
  ExtensionInstallScope,
  GlobalRefreshState,
  NavigationState,
  Tab,
  TabRuntimeUpdate,
  UiPreferences,
  UiPreferencesUpdate,
  UrlHistoryEntry,
  ViewportConfig,
  ViewportUpdate,
  WorkspaceRestoreSnapshot,
  WorkspaceState
} from '../../shared/types';

const DEFAULT_GROUP_ID = 'g_work';
const DEFAULT_CONTAINER_ID = 'c_admin';
const DEFAULT_TAB_ID = 't_google';
const DEFAULT_SLEEP_MINUTES = 10;

export function getContainerPartition(containerId: string): string {
  return `persist:${containerId}`;
}

export function createDefaultWorkspace(now = Date.now()): WorkspaceState {
  const group: ContainerGroup = {
    id: DEFAULT_GROUP_ID,
    name: '工作账号',
    order: 0,
    collapsed: false,
    createdAt: now,
    updatedAt: now
  };
  const container: Container = {
    id: DEFAULT_CONTAINER_ID,
    groupId: group.id,
    name: 'Admin',
    color: '#178EA6',
    order: 0,
    permissions: {
      defaultPolicy: 'allow',
      sitePermissions: {},
      updatedAt: now
    },
    viewport: createDefaultViewportConfig(),
    devTools: createDefaultDevToolsConfig(),
    createdAt: now,
    updatedAt: now
  };
  const tab: Tab = {
    id: DEFAULT_TAB_ID,
    containerId: container.id,
    url: DEFAULT_HOME_URL,
    title: '百度',
    favicon: null,
    isLoading: false,
    navigation: {
      canNavigateBack: false,
      canNavigateForward: false
    },
    devTools: createDefaultDevToolsConfig(),
    createdAt: now,
    updatedAt: now
  };

  return {
    groups: [group],
    containers: [container],
    tabs: [tab],
    bookmarks: [],
    urlHistory: [],
    networkProfiles: [],
    extensions: [],
    activeContainerId: container.id,
    activeTabByContainer: { [container.id]: tab.id },
    globalRefresh: null,
    ui: {
      deepSleepMinutes: DEFAULT_SLEEP_MINUTES,
      keepAwakeContainerIds: [],
      sidebarWidth: 292,
      sidebarCollapsed: false,
      statusBarCollapsed: false,
      globalRefreshPanelOpen: false,
      lastSavedAt: now
    }
  };
}

export function renameContainer(
  workspace: WorkspaceState,
  containerId: string,
  name: string,
  now = Date.now()
): WorkspaceState {
  const normalized = name.trim();
  if (!normalized) {
    throw new Error('Container name is required');
  }

  return {
    ...workspace,
    containers: workspace.containers.map((container) =>
      container.id === containerId ? { ...container, name: normalized, updatedAt: now } : container
    )
  };
}

export function updateContainerNotes(
  workspace: WorkspaceState,
  containerId: string,
  note: string,
  now = Date.now()
): WorkspaceState {
  if (!workspace.containers.some((container) => container.id === containerId)) {
    throw new Error(`Container not found: ${containerId}`);
  }
  const normalized = note.trim();

  return {
    ...workspace,
    containers: workspace.containers.map((container) =>
      container.id === containerId
        ? {
            ...container,
            note: normalized || undefined,
            updatedAt: now
          }
        : container
    )
  };
}

export function createGroup(workspace: WorkspaceState, name: string, now = Date.now()): WorkspaceState {
  const normalized = name.trim();
  if (!normalized) {
    throw new Error('Group name is required');
  }
  const group: ContainerGroup = {
    id: `g_${now}_${workspace.groups.length}`,
    name: normalized,
    order: workspace.groups.length,
    collapsed: false,
    createdAt: now,
    updatedAt: now
  };

  return {
    ...workspace,
    groups: [...workspace.groups, group]
  };
}

export function renameGroup(workspace: WorkspaceState, groupId: string, name: string, now = Date.now()): WorkspaceState {
  const normalized = name.trim();
  if (!normalized) {
    throw new Error('Group name is required');
  }
  if (!workspace.groups.some((group) => group.id === groupId)) {
    throw new Error(`Group not found: ${groupId}`);
  }

  return {
    ...workspace,
    groups: workspace.groups.map((group) =>
      group.id === groupId ? { ...group, name: normalized, updatedAt: now } : group
    )
  };
}

export function setGroupCollapsed(
  workspace: WorkspaceState,
  groupId: string,
  collapsed: boolean,
  now = Date.now()
): WorkspaceState {
  if (!workspace.groups.some((group) => group.id === groupId)) {
    throw new Error(`Group not found: ${groupId}`);
  }

  return {
    ...workspace,
    groups: workspace.groups.map((group) => (group.id === groupId ? { ...group, collapsed, updatedAt: now } : group))
  };
}

export function deleteGroup(workspace: WorkspaceState, groupId: string, now = Date.now()): WorkspaceState {
  if (!workspace.groups.some((group) => group.id === groupId)) {
    throw new Error(`Group not found: ${groupId}`);
  }
  if (workspace.containers.some((container) => container.groupId === groupId)) {
    throw new Error('Cannot delete a non-empty group');
  }
  if (workspace.groups.length <= 1) {
    throw new Error('Cannot delete the last group');
  }

  const groups = workspace.groups
    .filter((group) => group.id !== groupId)
    .sort((first, second) => first.order - second.order)
    .map((group, order) => (group.order === order ? group : { ...group, order, updatedAt: now }));

  return {
    ...workspace,
    groups
  };
}

export interface CreateContainerInput {
  groupId: string;
  name: string;
  color: string;
}

export interface CreateBookmarkInput {
  containerId?: string;
  title: string;
  url: string;
  favicon?: string;
}

export interface UpdateBookmarkInput {
  title?: string;
  url?: string;
  favicon?: string | null;
}

export function createContainer(workspace: WorkspaceState, input: CreateContainerInput, now = Date.now()): WorkspaceState {
  const normalized = input.name.trim();
  if (!normalized) {
    throw new Error('Container name is required');
  }
  if (!workspace.groups.some((group) => group.id === input.groupId)) {
    throw new Error(`Group not found: ${input.groupId}`);
  }

  const existingInGroup = workspace.containers.filter((container) => container.groupId === input.groupId);
  const container: Container = {
    id: `c_${crypto.randomUUID()}`,
    groupId: input.groupId,
    name: normalized,
    color: input.color,
    order: existingInGroup.length,
    permissions: {
      defaultPolicy: 'allow',
      sitePermissions: {},
      updatedAt: now
    },
    viewport: createDefaultViewportConfig(),
    devTools: createDefaultDevToolsConfig(),
    createdAt: now,
    updatedAt: now
  };
  const tab: Tab = {
    id: `t_${now}_${workspace.tabs.length}`,
    containerId: container.id,
    url: DEFAULT_HOME_URL,
    title: '百度',
    favicon: null,
    isLoading: false,
    navigation: {
      canNavigateBack: false,
      canNavigateForward: false
    },
    devTools: createDefaultDevToolsConfig(),
    createdAt: now,
    updatedAt: now
  };

  return {
    ...workspace,
    containers: [...workspace.containers, container],
    tabs: [...workspace.tabs, tab],
    activeContainerId: container.id,
    activeTabByContainer: {
      ...workspace.activeTabByContainer,
      [container.id]: tab.id
    }
  };
}

export function moveContainerToGroup(
  workspace: WorkspaceState,
  containerId: string,
  groupId: string,
  now = Date.now()
): WorkspaceState {
  const existing = workspace.containers.find((container) => container.id === containerId);
  if (!existing) {
    throw new Error(`Container not found: ${containerId}`);
  }
  if (!workspace.groups.some((group) => group.id === groupId)) {
    throw new Error(`Group not found: ${groupId}`);
  }
  if (existing.groupId === groupId) {
    return workspace;
  }

  const targetOrder = workspace.containers.filter((container) => container.groupId === groupId).length;
  const reassignedContainers = workspace.containers.map((container) =>
    container.id === containerId ? { ...container, groupId, order: targetOrder, updatedAt: now } : container
  );

  return {
    ...workspace,
    containers: compactContainerOrders(reassignedContainers, [existing.groupId, groupId], now)
  };
}

export function reorderGroups(workspace: WorkspaceState, orderedIds: string[], now = Date.now()): WorkspaceState {
  const existingIds = new Set(workspace.groups.map((group) => group.id));
  for (const groupId of orderedIds) {
    if (!existingIds.has(groupId)) {
      throw new Error(`Group not found: ${groupId}`);
    }
  }
  if (orderedIds.length !== workspace.groups.length || new Set(orderedIds).size !== orderedIds.length) {
    throw new Error('Group reorder must include every group exactly once');
  }

  const nextOrder = new Map(orderedIds.map((groupId, order) => [groupId, order]));
  return {
    ...workspace,
    groups: workspace.groups
      .map((group) => {
        const order = nextOrder.get(group.id)!;
        return group.order === order ? group : { ...group, order, updatedAt: now };
      })
      .sort((first, second) => first.order - second.order)
  };
}

export function reorderContainers(
  workspace: WorkspaceState,
  groupId: string,
  orderedIds: string[],
  now = Date.now()
): WorkspaceState {
  if (!workspace.groups.some((group) => group.id === groupId)) {
    throw new Error(`Group not found: ${groupId}`);
  }

  const containersById = new Map(workspace.containers.map((container) => [container.id, container]));
  for (const containerId of orderedIds) {
    const container = containersById.get(containerId);
    if (!container) {
      throw new Error(`Container not found: ${containerId}`);
    }
    if (container.groupId !== groupId) {
      throw new Error(`Container does not belong to group ${groupId}: ${containerId}`);
    }
  }

  const groupContainers = workspace.containers.filter((container) => container.groupId === groupId);
  if (orderedIds.length !== groupContainers.length || new Set(orderedIds).size !== orderedIds.length) {
    throw new Error('Container reorder must include every container in the group exactly once');
  }

  const nextOrder = new Map(orderedIds.map((containerId, order) => [containerId, order]));
  return {
    ...workspace,
    containers: workspace.containers.map((container) => {
      const order = nextOrder.get(container.id);
      if (order === undefined || container.order === order) {
        return container;
      }
      return { ...container, order, updatedAt: now };
    })
  };
}

export function activateContainer(workspace: WorkspaceState, containerId: string): WorkspaceState {
  if (!workspace.containers.some((container) => container.id === containerId)) {
    throw new Error(`Container not found: ${containerId}`);
  }
  const existingTabId = workspace.activeTabByContainer[containerId];
  const fallbackTab = workspace.tabs.find((tab) => tab.containerId === containerId);
  if (!existingTabId && !fallbackTab) {
    return createTab(workspace, containerId);
  }

  return {
    ...workspace,
    activeContainerId: containerId,
    activeTabByContainer: {
      ...workspace.activeTabByContainer,
      [containerId]: existingTabId ?? fallbackTab!.id
    }
  };
}

export function createTab(
  workspace: WorkspaceState,
  containerId: string,
  url = DEFAULT_HOME_URL,
  now = Date.now(),
  openerId?: string
): WorkspaceState {
  if (openerId && !workspace.tabs.some((item) => item.id === openerId && item.containerId === containerId)) return workspace;
  if (!workspace.containers.some((container) => container.id === containerId)) {
    throw new Error(`Container not found: ${containerId}`);
  }

  const tab: Tab = {
    id: `t_${now}_${workspace.tabs.length}`,
    ...(openerId ? { openerId } : {}),
    containerId,
    url,
    title: titleFromUrl(url),
    favicon: null,
    isLoading: false,
    navigation: {
      canNavigateBack: false,
      canNavigateForward: false
    },
    devTools: createDefaultDevToolsConfig(),
    createdAt: now,
    updatedAt: now
  };

  const tabs = [...workspace.tabs, tab];
  if (openerId && (workspace.activeContainerId !== containerId || workspace.activeTabByContainer[containerId] !== openerId)) {
    return { ...workspace, tabs };
  }
  return {
    ...workspace,
    tabs,
    activeContainerId: containerId,
    activeTabByContainer: {
      ...workspace.activeTabByContainer,
      [containerId]: tab.id
    }
  };
}

export function createBookmark(
  workspace: WorkspaceState,
  input: CreateBookmarkInput,
  now = Date.now()
): WorkspaceState {
  const url = normalizeNavigationInput(input.url);
  const title = input.title.trim() || titleFromUrl(url);
  if (input.containerId !== undefined && !workspace.containers.some((item) => item.id === input.containerId)) {
    throw new Error('收藏所属容器不存在');
  }
  const existing = workspace.bookmarks.find((bookmark) => bookmark.containerId === input.containerId && bookmark.url === url);
  if (existing) {
    return updateBookmark(workspace, existing.id, { title, ...(input.favicon ? { favicon: input.favicon } : {}) }, now);
  }
  const bookmark: Bookmark = {
    ...(input.containerId ? { containerId: input.containerId } : {}),
    id: `b_${now}_${workspace.bookmarks.length}`,
    title,
    url,
    ...(input.favicon ? { favicon: input.favicon } : {}),
    createdAt: now,
    updatedAt: now
  };

  return {
    ...workspace,
    bookmarks: [...workspace.bookmarks, bookmark]
  };
}

export function updateBookmark(
  workspace: WorkspaceState,
  bookmarkId: string,
  input: UpdateBookmarkInput,
  now = Date.now()
): WorkspaceState {
  const existing = workspace.bookmarks.find((bookmark) => bookmark.id === bookmarkId);
  if (!existing) {
    throw new Error(`Bookmark not found: ${bookmarkId}`);
  }

  const nextUrl = input.url !== undefined ? normalizeNavigationInput(input.url) : existing.url;
  const duplicate = workspace.bookmarks.find((bookmark) =>
    bookmark.containerId === existing.containerId && bookmark.id !== bookmarkId && bookmark.url === nextUrl);
  if (duplicate) {
    throw new Error(`Bookmark URL already exists: ${nextUrl}`);
  }

  const titleInput = input.title !== undefined ? input.title.trim() : existing.title;
  const nextTitle = titleInput || titleFromUrl(nextUrl);
  const nextBookmark: Bookmark = {
    ...existing,
    title: nextTitle,
    url: nextUrl,
    updatedAt: now
  };
  if (input.favicon === null) {
    delete nextBookmark.favicon;
  } else if (input.favicon !== undefined) {
    nextBookmark.favicon = input.favicon;
  }

  return {
    ...workspace,
    bookmarks: workspace.bookmarks.map((bookmark) => (bookmark.id === bookmarkId ? nextBookmark : bookmark))
  };
}

export function deleteBookmark(workspace: WorkspaceState, bookmarkId: string): WorkspaceState {
  if (!workspace.bookmarks.some((bookmark) => bookmark.id === bookmarkId)) {
    throw new Error(`Bookmark not found: ${bookmarkId}`);
  }

  return {
    ...workspace,
    bookmarks: workspace.bookmarks.filter((bookmark) => bookmark.id !== bookmarkId)
  };
}

export function openBookmarkInContainer(
  workspace: WorkspaceState,
  bookmarkId: string,
  containerId: string,
  now = Date.now(),
  newTab = false
): WorkspaceState {
  const bookmark = workspace.bookmarks.find((item) => item.id === bookmarkId);
  if (!bookmark) {
    throw new Error(`Bookmark not found: ${bookmarkId}`);
  }
  if (bookmark.containerId && bookmark.containerId !== containerId) throw new Error('请选择收藏所属的容器');

  if (!workspace.containers.some((container) => container.id === containerId)) {
    throw new Error(`Container not found: ${containerId}`);
  }

  const activeTabId = workspace.activeTabByContainer[containerId];
  const fallbackTab = workspace.tabs.find((tab) => tab.containerId === containerId);
  const targetTabId = activeTabId ?? fallbackTab?.id;
  if (newTab || !targetTabId) {
    return createTab(workspace, containerId, bookmark.url, now);
  }

  return {
    ...workspace,
    activeContainerId: containerId,
    activeTabByContainer: {
      ...workspace.activeTabByContainer,
      [containerId]: targetTabId
    },
    tabs: workspace.tabs.map((tab) =>
      tab.id === targetTabId
        ? { ...tab, url: bookmark.url, title: titleFromUrl(bookmark.url), isLoading: true, updatedAt: now }
        : tab
    )
  };
}

export function recordSuccessfulUrlVisit(
  workspace: WorkspaceState,
  input: { url: string; title?: string },
  now = Date.now()
): WorkspaceState {
  const url = input.url.trim();
  if (!isHistoryEligibleUrl(url)) {
    return workspace;
  }
  const title = input.title?.trim() || titleFromUrl(url);
  const existing = workspace.urlHistory.find((entry) => entry.url === url);
  const nextHistory = existing
    ? workspace.urlHistory.map((entry) =>
        entry.url === url
          ? { ...entry, title, visitCount: entry.visitCount + 1, lastVisitedAt: now, updatedAt: now }
          : entry
      )
    : [
        ...workspace.urlHistory,
        {
          id: `h_${now}_${workspace.urlHistory.length}`,
          url,
          title,
          visitCount: 1,
          createdAt: now,
          lastVisitedAt: now,
          updatedAt: now
        }
      ];

  return {
    ...workspace,
    urlHistory: nextHistory.sort((first, second) => second.lastVisitedAt - first.lastVisitedAt).slice(0, 200)
  };
}

export function recordContainerSitePermission(
  workspace: WorkspaceState,
  containerId: string,
  origin: string,
  permission: string,
  now = Date.now()
): WorkspaceState {
  const normalizedOrigin = origin.trim();
  const normalizedPermission = permission.trim();
  if (!workspace.containers.some((container) => container.id === containerId)) {
    throw new Error(`Container not found: ${containerId}`);
  }
  if (!normalizedOrigin) {
    throw new Error('Permission origin is required');
  }
  if (!normalizedPermission) {
    throw new Error('Permission name is required');
  }

  return {
    ...workspace,
    containers: workspace.containers.map((container) =>
      container.id === containerId
        ? {
            ...container,
            permissions: {
              defaultPolicy: 'allow',
              sitePermissions: {
                ...container.permissions.sitePermissions,
                [normalizedOrigin]: {
                  ...(container.permissions.sitePermissions[normalizedOrigin] ?? {}),
                  [normalizedPermission]: 'allow'
                }
              },
              updatedAt: now
            },
            updatedAt: now
          }
        : container
    )
  };
}

export function createExtensionInstall(
  workspace: WorkspaceState,
  input: CreateExtensionInstallInput,
  now = Date.now()
): WorkspaceState {
  const name = input.name.trim();
  const version = input.version.trim();
  const managedPath = input.managedPath.trim();
  if (!input.id.trim()) {
    throw new Error('Extension id is required');
  }
  if (!name) {
    throw new Error('Extension name is required');
  }
  if (!version) {
    throw new Error('Extension version is required');
  }
  if (!managedPath) {
    throw new Error('Extension managed path is required');
  }
  if (workspace.extensions.some((extension) => extension.id === input.id)) {
    throw new Error(`Extension already installed: ${input.id}`);
  }

  const extension: ExtensionInstall = {
    id: input.id,
    ...(input.runtimeExtensionId ? { runtimeExtensionId: input.runtimeExtensionId } : {}),
    name,
    version,
    ...(input.description ? { description: input.description } : {}),
    ...(input.manifestVersion ? { manifestVersion: input.manifestVersion } : {}),
    ...(input.action ? { action: { ...input.action } } : {}),
    sourceType: input.sourceType,
    managedPath,
    enabled: true,
    pinned: true,
    installScope: { type: 'all-containers' },
    grantedPermissions: normalizeStringList(input.permissions ?? []),
    grantedHostPermissions: normalizeStringList(input.hostPermissions ?? []),
    compatibility: input.compatibilityRecord?.result ?? input.compatibility ?? 'unknown',
    ...(input.compatibilityRecord ? { compatibilityRecord: input.compatibilityRecord } : {}),
    createdAt: now,
    updatedAt: now
  };

  return {
    ...workspace,
    extensions: [...workspace.extensions, extension]
  };
}

export function updateExtensionInstall(
  workspace: WorkspaceState,
  input: CreateExtensionInstallInput,
  now = Date.now()
): WorkspaceState {
  const existing = workspace.extensions.find((extension) => extension.id === input.id);
  if (!existing) {
    throw new Error(`Extension not found: ${input.id}`);
  }
  const name = input.name.trim();
  const version = input.version.trim();
  const managedPath = input.managedPath.trim();
  if (!name) {
    throw new Error('Extension name is required');
  }
  if (!version) {
    throw new Error('Extension version is required');
  }
  if (!managedPath) {
    throw new Error('Extension managed path is required');
  }

  const updatedExtension: ExtensionInstall = {
    id: existing.id,
    ...(input.runtimeExtensionId ? { runtimeExtensionId: input.runtimeExtensionId } : {}),
    name,
    version,
    ...(input.description ? { description: input.description } : {}),
    ...(input.manifestVersion ? { manifestVersion: input.manifestVersion } : {}),
    ...(input.action ? { action: { ...input.action } } : {}),
    sourceType: input.sourceType,
    managedPath,
    enabled: existing.enabled,
    pinned: existing.pinned,
    installScope: existing.installScope,
    grantedPermissions: normalizeStringList(input.permissions ?? []),
    grantedHostPermissions: normalizeStringList(input.hostPermissions ?? []),
    compatibility: input.compatibilityRecord?.result ?? input.compatibility ?? existing.compatibility,
    ...(input.compatibilityRecord
      ? { compatibilityRecord: input.compatibilityRecord }
      : existing.compatibilityRecord
        ? { compatibilityRecord: existing.compatibilityRecord }
        : {}),
    createdAt: existing.createdAt,
    updatedAt: now
  };

  return {
    ...workspace,
    extensions: workspace.extensions.map((extension) =>
      extension.id === input.id ? updatedExtension : extension
    )
  };
}

export function setExtensionEnabled(
  workspace: WorkspaceState,
  extensionId: string,
  enabled: boolean,
  now = Date.now()
): WorkspaceState {
  ensureExtensionExists(workspace, extensionId);
  return {
    ...workspace,
    extensions: workspace.extensions.map((extension) =>
      extension.id === extensionId ? { ...extension, enabled, updatedAt: now } : extension
    )
  };
}

export function setExtensionPinned(
  workspace: WorkspaceState,
  extensionId: string,
  pinned: boolean,
  now = Date.now()
): WorkspaceState {
  ensureExtensionExists(workspace, extensionId);
  return {
    ...workspace,
    extensions: workspace.extensions.map((extension) =>
      extension.id === extensionId ? { ...extension, pinned, updatedAt: now } : extension
    )
  };
}

export function setExtensionScope(
  workspace: WorkspaceState,
  extensionId: string,
  scope: ExtensionInstallScope,
  now = Date.now()
): WorkspaceState {
  ensureExtensionExists(workspace, extensionId);
  const normalizedScope = normalizeExtensionScope(workspace, scope);
  return {
    ...workspace,
    extensions: workspace.extensions.map((extension) =>
      extension.id === extensionId ? { ...extension, installScope: normalizedScope, updatedAt: now } : extension
    )
  };
}

export function setExtensionCompatibilityRecord(
  workspace: WorkspaceState,
  extensionId: string,
  record: ExtensionCompatibilityRecord,
  now = Date.now()
): WorkspaceState {
  ensureExtensionExists(workspace, extensionId);
  return {
    ...workspace,
    extensions: workspace.extensions.map((extension) =>
      extension.id === extensionId
        ? { ...extension, compatibility: record.result, compatibilityRecord: record, updatedAt: now }
        : extension
    )
  };
}

export function removeExtensionInstall(workspace: WorkspaceState, extensionId: string): WorkspaceState {
  ensureExtensionExists(workspace, extensionId);
  return {
    ...workspace,
    extensions: workspace.extensions.filter((extension) => extension.id !== extensionId)
  };
}

export function activateTab(workspace: WorkspaceState, tabId: string): WorkspaceState {
  const tab = workspace.tabs.find((item) => item.id === tabId);
  if (!tab) {
    throw new Error(`Tab not found: ${tabId}`);
  }
  if (!workspace.containers.some((container) => container.id === tab.containerId)) {
    throw new Error(`Container not found: ${tab.containerId}`);
  }

  return {
    ...workspace,
    activeContainerId: tab.containerId,
    activeTabByContainer: {
      ...workspace.activeTabByContainer,
      [tab.containerId]: tab.id
    }
  };
}

export function closeTab(workspace: WorkspaceState, tabId: string, now = Date.now()): WorkspaceState {
  const tab = workspace.tabs.find((item) => item.id === tabId);
  if (!tab) {
    throw new Error(`Tab not found: ${tabId}`);
  }

  const remainingTabs = workspace.tabs.filter((item) => item.id !== tabId);
  const remainingInContainer = remainingTabs.filter((item) => item.containerId === tab.containerId);
  const activeTabId = workspace.activeTabByContainer[tab.containerId];

  if (remainingInContainer.length === 0) {
    const withoutClosedTab = {
      ...workspace,
      tabs: remainingTabs,
      activeTabByContainer: Object.fromEntries(
        Object.entries(workspace.activeTabByContainer).filter(([containerId]) => containerId !== tab.containerId)
      )
    };
    const replacement = createTab(withoutClosedTab, tab.containerId, DEFAULT_HOME_URL, now);
    return { ...replacement, activeContainerId: workspace.activeContainerId };
  }

  const nextActiveTab =
    activeTabId === tabId
      ? remainingInContainer.find((item) => item.id === tab.openerId) ??
        remainingInContainer[Math.max(0, workspace.tabs.filter((item) => item.containerId === tab.containerId).indexOf(tab) - 1)]
      : remainingInContainer.find((item) => item.id === activeTabId) ?? remainingInContainer[0];

  return {
    ...workspace,
    tabs: remainingTabs,
    activeTabByContainer: {
      ...workspace.activeTabByContainer,
      [tab.containerId]: nextActiveTab.id
    }
  };
}

export function clearContainerData(
  workspace: WorkspaceState,
  containerId: string,
  now = Date.now()
): WorkspaceState {
  if (!workspace.containers.some((container) => container.id === containerId)) {
    throw new Error(`Container not found: ${containerId}`);
  }

  return {
    ...workspace,
    containers: workspace.containers.map((container) =>
      container.id === containerId ? { ...container, updatedAt: now } : container
    )
  };
}

export function deleteContainer(
  workspace: WorkspaceState,
  containerId: string,
  now = Date.now()
): WorkspaceState {
  if (!workspace.containers.some((container) => container.id === containerId)) {
    throw new Error(`Container not found: ${containerId}`);
  }

  const remainingContainers = workspace.containers.filter((container) => container.id !== containerId);
  workspace = {
    ...workspace,
    ui: { ...workspace.ui, keepAwakeContainerIds: workspace.ui.keepAwakeContainerIds.filter(id => id !== containerId) }
  };
  if (remainingContainers.length === 0) {
    return createFallbackContainerWorkspace(workspace, now);
  }

  const remainingContainerIds = new Set(remainingContainers.map((container) => container.id));
  const remainingTabs = workspace.tabs.filter((tab) => remainingContainerIds.has(tab.containerId));
  const remainingTabIds = new Set(remainingTabs.map((tab) => tab.id));
  const activeTabByContainer = Object.fromEntries(
    Object.entries(workspace.activeTabByContainer).filter(
      ([activeContainerId, activeTabId]) =>
        remainingContainerIds.has(activeContainerId) && remainingTabIds.has(activeTabId)
    )
  );
  const activeContainerId =
    workspace.activeContainerId && remainingContainerIds.has(workspace.activeContainerId)
      ? workspace.activeContainerId
      : selectFirstContainer(workspace.groups, remainingContainers).id;
  const activeTab = remainingTabs.find((tab) => tab.containerId === activeContainerId);

  return {
    ...workspace,
    containers: remainingContainers,
    bookmarks: workspace.bookmarks.filter((bookmark) => bookmark.containerId !== containerId),
    tabs: remainingTabs,
    activeContainerId,
    activeTabByContainer: {
      ...activeTabByContainer,
      ...(activeTab && !activeTabByContainer[activeContainerId] ? { [activeContainerId]: activeTab.id } : {})
    },
    globalRefresh: null
  };
}

export interface NavigationNormalizeOptions {
  searchBaseUrl?: string;
}

export function normalizeNavigationInput(input: string, options: NavigationNormalizeOptions = {}): string {
  const value = input.trim();
  if (!value) {
    throw new Error('Navigation input is required');
  }
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value) || value.startsWith('file://')) {
    return value;
  }
  if (looksLikeHostname(value)) {
    return `https://${value}`;
  }
  if (options.searchBaseUrl) {
    return buildSearchUrl(options.searchBaseUrl, value);
  }
  return `https://www.google.com/search?q=${encodeURIComponent(value)}`;
}

export function updateActiveTabUrl(
  workspace: WorkspaceState,
  input: string,
  now = Date.now(),
  options: NavigationNormalizeOptions = {}
): WorkspaceState {
  if (!workspace.activeContainerId) {
    throw new Error('No active container');
  }
  const activeTabId = workspace.activeTabByContainer[workspace.activeContainerId];
  if (!activeTabId) {
    throw new Error('No active tab');
  }
  const url = normalizeNavigationInput(input, options);

  return {
    ...workspace,
    tabs: workspace.tabs.map((tab) =>
      tab.id === activeTabId ? { ...tab, url, title: titleFromUrl(url), isLoading: true, updatedAt: now } : tab
    )
  };
}

export function updateTabRuntimeState(
  workspace: WorkspaceState,
  tabId: string,
  update: TabRuntimeUpdate,
  now = Date.now()
): WorkspaceState {
  if (!workspace.tabs.some((tab) => tab.id === tabId)) {
    throw new Error(`Tab not found: ${tabId}`);
  }

  return {
    ...workspace,
    tabs: workspace.tabs.map((tab) =>
      tab.id === tabId
        ? {
            ...tab,
            ...update,
            navigation: update.navigation ? { ...update.navigation } : tab.navigation,
            updatedAt: now
          }
        : tab
    )
  };
}

export function updateContainerViewport(
  workspace: WorkspaceState,
  containerId: string,
  viewport: ViewportUpdate,
  now = Date.now()
): WorkspaceState {
  const existing = workspace.containers.find((container) => container.id === containerId);
  if (!existing) {
    throw new Error(`Container not found: ${containerId}`);
  }

  const nextViewport = {
    ...existing.viewport,
    ...viewport
  };
  validateViewport(nextViewport);

  return {
    ...workspace,
    containers: workspace.containers.map((container) =>
      container.id === containerId ? { ...container, viewport: nextViewport, updatedAt: now } : container
    )
  };
}

export function updateContainerDevTools(
  workspace: WorkspaceState,
  containerId: string,
  devTools: DevToolsUpdate,
  now = Date.now()
): WorkspaceState {
  const existing = workspace.containers.find((container) => container.id === containerId);
  if (!existing) {
    throw new Error(`Container not found: ${containerId}`);
  }

  const nextDevTools = {
    ...existing.devTools,
    ...devTools
  };
  validateDevTools(nextDevTools);

  return {
    ...workspace,
    containers: workspace.containers.map((container) =>
      container.id === containerId ? { ...container, devTools: nextDevTools, updatedAt: now } : container
    )
  };
}

export function updateTabDevTools(
  workspace: WorkspaceState,
  tabId: string,
  devTools: DevToolsUpdate,
  now = Date.now()
): WorkspaceState {
  const existing = workspace.tabs.find((tab) => tab.id === tabId);
  if (!existing) {
    throw new Error(`Tab not found: ${tabId}`);
  }

  const nextDevTools = {
    ...existing.devTools,
    ...devTools
  };
  validateDevTools(nextDevTools);

  return {
    ...workspace,
    tabs: workspace.tabs.map((tab) => (tab.id === tabId ? { ...tab, devTools: nextDevTools, updatedAt: now } : tab))
  };
}

export function updateUiPreferences(
  workspace: WorkspaceState,
  preferences: UiPreferencesUpdate,
  now = Date.now()
): WorkspaceState {
  void now;
  const nextUi = {
    ...workspace.ui,
    ...preferences,
    sidebarCollapsed: false
  };
  validateUiPreferences(nextUi);

  return {
    ...workspace,
    ui: nextUi
  };
}

export function markWorkspaceSaved(workspace: WorkspaceState, now = Date.now()): WorkspaceState {
  return {
    ...workspace,
    ui: {
      ...workspace.ui,
      lastSavedAt: now
    }
  };
}

export function serializeWorkspaceForRestore(workspace: WorkspaceState): WorkspaceRestoreSnapshot {
  return structuredCloneWorkspace(workspace);
}

export function restoreWorkspaceSnapshot(snapshot: WorkspaceRestoreSnapshot, now = Date.now()): WorkspaceState {
  const restored = structuredCloneWorkspace(snapshot);
  restored.networkProfiles ??= [];
  if (!restored.groups.length) restored.groups = createDefaultWorkspace(now).groups;
  if (!restored.containers.length) return createFallbackContainerWorkspace(restored, now);
  const groupIds = new Set(restored.groups.map((group) => group.id));
  const fallbackGroup = selectFirstGroup(restored.groups);
  const fallbackGroupId = fallbackGroup?.id ?? null;
  const containers = restored.containers.map((container) => {
    const groupedContainer =
      groupIds.has(container.groupId) || !fallbackGroupId
        ? container
        : { ...container, groupId: fallbackGroupId, updatedAt: now };
    return {
      ...groupedContainer,
      devTools: restoreDevToolsConfig(groupedContainer.devTools)
    };
  });
  const containerIds = new Set(containers.map((container) => container.id));
  const validTabs = (restored.tabs ?? []).filter((tab) => containerIds.has(tab.containerId));
  const tabOwners = new Map(validTabs.map((tab) => [tab.id, tab.containerId]));
  const activeTabByContainer: Record<string, string> = Object.fromEntries(
    Object.entries(restored.activeTabByContainer ?? {}).filter(
      ([containerId, tabId]) => tabOwners.get(tabId) === containerId
    )
  );
  const repairedTabs = validTabs.map((tab) => ({
    ...tab,
    isLoading: false,
    navigation: { canNavigateBack: false, canNavigateForward: false },
    devTools: restoreTabDevToolsConfig(tab, containers, activeTabByContainer)
  }));

  const firstTabIds = new Map<string, string>();
  for (const tab of repairedTabs) {
    if (!firstTabIds.has(tab.containerId)) firstTabIds.set(tab.containerId, tab.id);
  }
  for (const container of containers) {
    const firstTabId = firstTabIds.get(container.id);
    if (!firstTabId) {
      const tab = createRestoredDefaultTab(container.id, now, repairedTabs.length);
      repairedTabs.push(tab);
      activeTabByContainer[container.id] = tab.id;
      continue;
    }
    if (!activeTabByContainer[container.id]) {
      activeTabByContainer[container.id] = firstTabId;
    }
  }

  const activeContainerId =
    restored.activeContainerId && containerIds.has(restored.activeContainerId)
      ? restored.activeContainerId
      : containers.length > 0
        ? selectFirstContainer(restored.groups, containers).id
        : null;

  return {
    ...restored,
    containers,
    urlHistory: restored.urlHistory ?? [],
    tabs: repairedTabs,
    globalRefresh: restored.globalRefresh?.running ? null : restored.globalRefresh,
    activeContainerId,
    activeTabByContainer,
    ui: restoreUiPreferences(restored.ui, now)
  };
}

export function createGlobalRefreshPlan(workspace: WorkspaceState, now = Date.now()): GlobalRefreshState {
  const hasTabs = workspace.tabs.length > 0;
  return {
    running: hasTabs,
    totalTabs: workspace.tabs.length,
    refreshedTabs: 0,
    failedTabs: [],
    startedAt: now,
    ...(hasTabs ? {} : { finishedAt: now })
  };
}

export function markRefreshResult(
  state: GlobalRefreshState,
  tab: Tab,
  result: { ok: true } | { ok: false; reason: string },
  now = Date.now()
): GlobalRefreshState {
  const failedTabs =
    result.ok === false
      ? [...state.failedTabs, { tabId: tab.id, containerId: tab.containerId, url: tab.url, reason: result.reason }]
      : state.failedTabs;
  const refreshedTabs = result.ok ? state.refreshedTabs + 1 : state.refreshedTabs;
  const processed = refreshedTabs + failedTabs.length;

  return {
    ...state,
    running: processed < state.totalTabs,
    refreshedTabs,
    failedTabs,
    finishedAt: processed >= state.totalTabs ? now : state.finishedAt
  };
}

function createRestoredDefaultTab(containerId: string, now: number, index: number): Tab {
  return {
    id: `t_${now}_${index}`,
    containerId,
    url: DEFAULT_HOME_URL,
    title: '百度',
    favicon: null,
    isLoading: false,
    navigation: {
      canNavigateBack: false,
      canNavigateForward: false
    },
    devTools: createDefaultDevToolsConfig(),
    createdAt: now,
    updatedAt: now
  };
}

function titleFromUrl(url: string): string {
  try {
    const parsed = new URL(url);
    if (parsed.origin === DEFAULT_HOME_URL && parsed.pathname === '/') return '百度';
    if (parsed.hostname === 'www.google.com' && parsed.pathname === '/') {
      return 'Google';
    }
    return parsed.hostname || url;
  } catch {
    return url;
  }
}

function looksLikeHostname(value: string): boolean {
  return /^[^\s/]+\.[^\s/]+/.test(value) || /^localhost(:\d+)?(\/.*)?$/.test(value);
}

function isHistoryEligibleUrl(url: string): boolean {
  return /^(https?|file):\/\//i.test(url);
}

function validateViewport(viewport: ViewportConfig): void {
  if (!Number.isFinite(viewport.width) || viewport.width <= 0) {
    throw new Error('Viewport width must be greater than 0');
  }
  if (!Number.isFinite(viewport.height) || viewport.height <= 0) {
    throw new Error('Viewport height must be greater than 0');
  }
  if (!Number.isFinite(viewport.scale) || viewport.scale < 0.25 || viewport.scale > 3) {
    throw new Error('Viewport scale must be between 0.25 and 3');
  }
}

function createDefaultViewportConfig(): ViewportConfig {
  return { ...DEFAULT_VIEWPORT_CONFIG };
}

function createDefaultDevToolsConfig(): DevToolsConfig {
  return {
    open: false,
    dock: 'bottom',
    size: 320
  };
}

function restoreDevToolsConfig(input: Partial<DevToolsConfig> | undefined, fallback = createDefaultDevToolsConfig()): DevToolsConfig {
  const restored = {
    ...fallback,
    ...(input ?? {})
  };
  validateDevTools(restored);
  return restored;
}

function restoreTabDevToolsConfig(
  tab: Tab,
  containers: Container[],
  activeTabByContainer: Record<string, string>
): DevToolsConfig {
  const existingDevTools = (tab as Partial<Tab>).devTools;
  if (existingDevTools) {
    return restoreDevToolsConfig(existingDevTools);
  }

  const containerDevTools =
    containers.find((container) => container.id === tab.containerId)?.devTools ?? createDefaultDevToolsConfig();
  return {
    ...containerDevTools,
    open: activeTabByContainer[tab.containerId] === tab.id ? containerDevTools.open : false
  };
}

function validateDevTools(devTools: DevToolsConfig): void {
  if (!['bottom', 'right', 'window'].includes(devTools.dock)) {
    throw new Error('DevTools dock must be bottom, right, or window');
  }
  if (!Number.isFinite(devTools.size) || devTools.size < 240 || devTools.size > 900) {
    throw new Error('DevTools size must be between 240 and 900');
  }
}

function validateUiPreferences(ui: UiPreferences): void {
  if (!sleepMinutes.includes(ui.deepSleepMinutes) || !Array.isArray(ui.keepAwakeContainerIds) ||
      !ui.keepAwakeContainerIds.every(id => typeof id === 'string')) {
    throw new Error('Invalid sleep preferences');
  }
  if (!Number.isFinite(ui.sidebarWidth) || ui.sidebarWidth < 200 || ui.sidebarWidth > 420) {
    throw new Error('Sidebar width must be between 200 and 420');
  }
  if (!Number.isFinite(ui.lastSavedAt) || ui.lastSavedAt <= 0) {
    throw new Error('Last saved time must be a positive timestamp');
  }
}

function restoreUiPreferences(ui: Partial<UiPreferences> | undefined, now: number): UiPreferences {
  const restored = {
    deepSleepMinutes: ui?.deepSleepMinutes ?? DEFAULT_SLEEP_MINUTES,
    keepAwakeContainerIds: ui?.keepAwakeContainerIds ?? [],
    sidebarWidth: ui?.sidebarWidth ?? 292,
    sidebarCollapsed: false,
    statusBarCollapsed: ui?.statusBarCollapsed ?? false,
    globalRefreshPanelOpen: ui?.globalRefreshPanelOpen ?? false,
    lastSavedAt: Number.isFinite(ui?.lastSavedAt) && (ui?.lastSavedAt ?? 0) > 0 ? ui!.lastSavedAt! : now
  };
  validateUiPreferences(restored);
  return restored;
}

function ensureExtensionExists(workspace: WorkspaceState, extensionId: string): void {
  if (!workspace.extensions.some((extension) => extension.id === extensionId)) {
    throw new Error(`Extension not found: ${extensionId}`);
  }
}

function normalizeExtensionScope(workspace: WorkspaceState, scope: ExtensionInstallScope): ExtensionInstallScope {
  if (scope.type === 'all-containers') {
    return { type: 'all-containers' };
  }

  const containerIds = normalizeStringList(scope.containerIds);
  if (containerIds.length === 0) {
    throw new Error('Extension selected container scope must include at least one container');
  }
  const knownContainerIds = new Set(workspace.containers.map((container) => container.id));
  const missingContainerId = containerIds.find((containerId) => !knownContainerIds.has(containerId));
  if (missingContainerId) {
    throw new Error(`Container not found: ${missingContainerId}`);
  }

  return { type: 'selected-containers', containerIds };
}

function normalizeStringList(values: string[]): string[] {
  return [...new Set(values.map((value) => value.trim()).filter(Boolean))];
}

function structuredCloneWorkspace(workspace: WorkspaceState): WorkspaceState {
  return JSON.parse(JSON.stringify(workspace)) as WorkspaceState;
}

function compactContainerOrders(containers: Container[], groupIds: string[], now: number): Container[] {
  const groupIdSet = new Set(groupIds);
  const nextOrders = new Map<string, number>();

  for (const groupId of groupIdSet) {
    const groupContainers = containers
      .filter((container) => container.groupId === groupId)
      .sort((first, second) => first.order - second.order);
    groupContainers.forEach((container, order) => nextOrders.set(container.id, order));
  }

  return containers.map((container) => {
    const nextOrder = nextOrders.get(container.id);
    if (nextOrder === undefined || nextOrder === container.order) {
      return container;
    }
    return { ...container, order: nextOrder, updatedAt: now };
  });
}

function selectFirstContainer(groups: ContainerGroup[], containers: Container[]): Container {
  const groupOrder = new Map(groups.map((group) => [group.id, group.order]));
  return [...containers].sort((first, second) => {
    const firstGroupOrder = groupOrder.get(first.groupId) ?? Number.MAX_SAFE_INTEGER;
    const secondGroupOrder = groupOrder.get(second.groupId) ?? Number.MAX_SAFE_INTEGER;
    if (firstGroupOrder !== secondGroupOrder) {
      return firstGroupOrder - secondGroupOrder;
    }
    return first.order - second.order;
  })[0];
}

function createFallbackContainerWorkspace(workspace: WorkspaceState, now: number): WorkspaceState {
  const group =
    selectFirstGroup(workspace.groups) ?? {
      id: `g_${now}_0`,
      name: '工作账号',
      order: 0,
      collapsed: false,
      createdAt: now,
      updatedAt: now
    };
  const container: Container = {
    id: `c_${crypto.randomUUID()}`,
    groupId: group.id,
    name: 'Admin',
    color: '#178EA6',
    order: 0,
    permissions: {
      defaultPolicy: 'allow',
      sitePermissions: {},
      updatedAt: now
    },
    viewport: createDefaultViewportConfig(),
    devTools: createDefaultDevToolsConfig(),
    createdAt: now,
    updatedAt: now
  };
  const tab: Tab = {
    id: `t_${now}_0`,
    containerId: container.id,
    url: DEFAULT_HOME_URL,
    title: '百度',
    favicon: null,
    isLoading: false,
    navigation: {
      canNavigateBack: false,
      canNavigateForward: false
    },
    devTools: createDefaultDevToolsConfig(),
    createdAt: now,
    updatedAt: now
  };

  return {
    ...workspace,
    groups: workspace.groups.length > 0 ? workspace.groups : [group],
    containers: [container],
    tabs: [tab],
    urlHistory: workspace.urlHistory ?? [],
    activeContainerId: container.id,
    activeTabByContainer: { [container.id]: tab.id },
    globalRefresh: null
  };
}

function selectFirstGroup(groups: ContainerGroup[]): ContainerGroup | null {
  return [...groups].sort((first, second) => first.order - second.order)[0] ?? null;
}

function buildSearchUrl(searchBaseUrl: string, query: string): string {
  const searchUrl = new URL('/search', searchBaseUrl);
  searchUrl.search = `q=${encodeURIComponent(query)}`;
  return searchUrl.toString();
}
