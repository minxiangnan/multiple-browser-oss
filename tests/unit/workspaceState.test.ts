import { describe, expect, it } from 'vitest';
import {
  activateContainer,
  activateTab,
  clearContainerData,
  closeTab,
  createBookmark,
  createContainer,
  createDefaultWorkspace,
  createExtensionInstall,
  createGlobalRefreshPlan,
  createGroup,
  createTab,
  deleteBookmark,
  deleteContainer,
  deleteGroup,
  getContainerPartition,
  moveContainerToGroup,
  normalizeNavigationInput,
  openBookmarkInContainer,
  recordContainerSitePermission,
  recordSuccessfulUrlVisit,
  removeExtensionInstall,
  reorderContainers,
  reorderGroups,
  restoreWorkspaceSnapshot,
  renameGroup,
  renameContainer,
  setExtensionCompatibilityRecord,
  setGroupCollapsed,
  setExtensionEnabled,
  setExtensionPinned,
  setExtensionScope,
  updateBookmark,
  updateExtensionInstall,
  updateActiveTabUrl,
  updateContainerDevTools,
  updateContainerNotes,
  updateContainerViewport,
  updateTabDevTools,
  updateTabRuntimeState,
  updateUiPreferences,
  markRefreshResult,
  markWorkspaceSaved
} from '../../src/main/domain/workspace';

describe('workspace domain', () => {
  it('creates a default workspace with one group, one container, and one Baidu tab', () => {
    const workspace = createDefaultWorkspace(1_783_200_000_000);

    expect(workspace.groups).toHaveLength(1);
    expect(workspace.groups[0]).toMatchObject({ name: '工作账号', collapsed: false });
    expect(workspace.containers).toHaveLength(1);
    expect(workspace.containers[0].name).toBe('Admin');
    expect(workspace.tabs).toHaveLength(1);
    expect(workspace.tabs[0].url).toBe('https://www.baidu.com');
    expect(workspace.activeContainerId).toBe(workspace.containers[0].id);
    expect(workspace.activeTabByContainer[workspace.containers[0].id]).toBe(workspace.tabs[0].id);
  });

  it('tracks global refresh progress and completes empty plans immediately', () => {
    const workspace = createDefaultWorkspace(1_783_200_000_000);
    const plan = createGlobalRefreshPlan(workspace, 1_783_200_001_000);
    const completed = markRefreshResult(plan, workspace.tabs[0], { ok: true }, 1_783_200_002_000);

    expect(plan).toMatchObject({ running: true, totalTabs: 1, refreshedTabs: 0, failedTabs: [] });
    expect(completed).toMatchObject({
      running: false,
      totalTabs: 1,
      refreshedTabs: 1,
      failedTabs: [],
      finishedAt: 1_783_200_002_000
    });

    const emptyPlan = createGlobalRefreshPlan({ ...workspace, tabs: [] }, 1_783_200_003_000);

    expect(emptyPlan).toMatchObject({
      running: false,
      totalTabs: 0,
      refreshedTabs: 0,
      failedTabs: [],
      finishedAt: 1_783_200_003_000
    });
  });

  it('keeps the partition stable when a container is renamed', () => {
    const workspace = createDefaultWorkspace(1_783_200_000_000);
    const container = workspace.containers[0];
    const before = getContainerPartition(container.id);

    const updated = renameContainer(workspace, container.id, 'Client Admin', 1_783_200_001_000);

    const renamed = updated.containers.find((item) => item.id === container.id);
    expect(renamed?.name).toBe('Client Admin');
    expect(getContainerPartition(container.id)).toBe(before);
    expect(updated.activeContainerId).toBe(container.id);
  });

  it('rejects empty container names', () => {
    const workspace = createDefaultWorkspace(1_783_200_000_000);

    expect(() => renameContainer(workspace, workspace.containers[0].id, '   ', 1_783_200_001_000)).toThrow(
      'Container name is required'
    );
  });

  it('updates per-container notes without changing identity or other containers', () => {
    const workspace = createDefaultWorkspace(1_783_200_000_000);
    const groupId = workspace.groups[0].id;
    const withClient = createContainer(
      workspace,
      { groupId, name: 'Client Notes', color: '#f5222d' },
      1_783_200_001_000
    );
    const admin = withClient.containers[0];
    const client = withClient.containers.find((container) => container.name === 'Client Notes')!;

    const updated = updateContainerNotes(
      withClient,
      client.id,
      '账号：client@example.com\n密码：plain-text-by-user-choice',
      1_783_200_002_000
    );

    const notedClient = updated.containers.find((container) => container.id === client.id);
    expect(notedClient).toMatchObject({
      id: client.id,
      groupId,
      name: 'Client Notes',
      note: '账号：client@example.com\n密码：plain-text-by-user-choice',
      updatedAt: 1_783_200_002_000
    });
    expect(getContainerPartition(client.id)).toBe(`persist:${client.id}`);
    expect(updated.containers.find((container) => container.id === admin.id)?.note).toBeUndefined();
  });

  it('trims and clears per-container notes', () => {
    const workspace = createDefaultWorkspace(1_783_200_000_000);
    const container = workspace.containers[0];
    const withNote = updateContainerNotes(workspace, container.id, '  keep this  ', 1_783_200_001_000);
    const cleared = updateContainerNotes(withNote, container.id, '   ', 1_783_200_002_000);

    expect(withNote.containers[0].note).toBe('keep this');
    expect(cleared.containers[0].note).toBeUndefined();
    expect(cleared.containers[0].updatedAt).toBe(1_783_200_002_000);
  });

  it('normalizes navigation input like Chrome-style address bars', () => {
    expect(normalizeNavigationInput('example.com')).toBe('https://example.com');
    expect(normalizeNavigationInput('https://example.com/path')).toBe('https://example.com/path');
    expect(normalizeNavigationInput('hello world')).toBe('https://www.google.com/search?q=hello%20world');
  });

  it('normalizes search input through a fixture search base when provided', () => {
    expect(normalizeNavigationInput('electron browser test', { searchBaseUrl: 'http://127.0.0.1:3010' })).toBe(
      'http://127.0.0.1:3010/search?q=electron%20browser%20test'
    );
  });

  it('updates the active tab url without changing the active container', () => {
    const workspace = createDefaultWorkspace(1_783_200_000_000);
    const updated = updateActiveTabUrl(workspace, 'https://example.com/orders', 1_783_200_001_000);
    const activeTabId = updated.activeTabByContainer[updated.activeContainerId!];

    expect(updated.tabs.find((tab) => tab.id === activeTabId)?.url).toBe('https://example.com/orders');
    expect(updated.activeContainerId).toBe(workspace.activeContainerId);
  });

  it('updates runtime tab state from Chromium navigation events without changing container selection', () => {
    const workspace = createDefaultWorkspace(1_783_200_000_000);
    const activeTabId = workspace.activeTabByContainer[workspace.activeContainerId!];

    const updated = updateTabRuntimeState(
      workspace,
      activeTabId,
      {
        url: 'http://127.0.0.1:3010/title?name=Admin',
        title: 'Admin Workspace',
        isLoading: false,
        navigation: { canNavigateBack: true, canNavigateForward: false }
      },
      1_783_200_001_000
    );

    expect(updated.activeContainerId).toBe(workspace.activeContainerId);
    expect(updated.activeTabByContainer).toEqual(workspace.activeTabByContainer);
    expect(updated.tabs.find((tab) => tab.id === activeTabId)).toMatchObject({
      url: 'http://127.0.0.1:3010/title?name=Admin',
      title: 'Admin Workspace',
      isLoading: false,
      navigation: { canNavigateBack: true, canNavigateForward: false },
      updatedAt: 1_783_200_001_000
    });
  });

  it('records successful URL visits once and orders history by latest visit', () => {
    const workspace = createDefaultWorkspace(1_783_200_000_000);
    const firstVisit = recordSuccessfulUrlVisit(
      workspace,
      { url: 'https://example.com/orders', title: 'Orders' },
      1_783_200_001_000
    );
    const secondVisit = recordSuccessfulUrlVisit(
      firstVisit,
      { url: 'https://example.com/dashboard', title: 'Dashboard' },
      1_783_200_002_000
    );
    const repeatedVisit = recordSuccessfulUrlVisit(
      secondVisit,
      { url: 'https://example.com/orders', title: 'Orders Updated' },
      1_783_200_003_000
    );

    expect(repeatedVisit.urlHistory).toEqual([
      {
        id: 'h_1783200001000_0',
        url: 'https://example.com/orders',
        title: 'Orders Updated',
        visitCount: 2,
        createdAt: 1_783_200_001_000,
        lastVisitedAt: 1_783_200_003_000,
        updatedAt: 1_783_200_003_000
      },
      {
        id: 'h_1783200002000_1',
        url: 'https://example.com/dashboard',
        title: 'Dashboard',
        visitCount: 1,
        createdAt: 1_783_200_002_000,
        lastVisitedAt: 1_783_200_002_000,
        updatedAt: 1_783_200_002_000
      }
    ]);
  });

  it('does not record internal, blank, or extension URLs in address history', () => {
    const workspace = createDefaultWorkspace(1_783_200_000_000);
    const withHttpVisit = recordSuccessfulUrlVisit(
      workspace,
      { url: 'https://example.com/orders', title: 'Orders' },
      1_783_200_001_000
    );

    const afterInternalVisits = ['about:blank', 'devtools://devtools/bundled/inspector.html', 'chrome-extension://fixture/popup.html', 'mb://extensions']
      .reduce(
        (currentWorkspace, url, index) =>
          recordSuccessfulUrlVisit(currentWorkspace, { url, title: `Internal ${index}` }, 1_783_200_002_000 + index),
        withHttpVisit
      );

    expect(afterInternalVisits.urlHistory).toEqual(withHttpVisit.urlHistory);
  });

  it('restores older workspace snapshots by adding empty URL history', () => {
    const workspace = createDefaultWorkspace(1_783_200_000_000);
    const legacySnapshot = { ...workspace };
    delete (legacySnapshot as Partial<typeof workspace>).urlHistory;

    const restored = restoreWorkspaceSnapshot(legacySnapshot as typeof workspace);

    expect(restored.urlHistory).toEqual([]);
  });

  it('creates a group with stable order and rejects empty group names', () => {
    const workspace = createDefaultWorkspace(1_783_200_000_000);
    const updated = createGroup(workspace, '客户环境', 1_783_200_001_000);

    expect(updated.groups.map((group) => group.name)).toEqual(['工作账号', '客户环境']);
    expect(updated.groups[1]).toMatchObject({ order: 1, collapsed: false });
    expect(() => createGroup(workspace, '   ', 1_783_200_001_000)).toThrow('Group name is required');
  });

  it('renames a group without changing containers or partitions', () => {
    const workspace = createDefaultWorkspace(1_783_200_000_000);
    const groupId = workspace.groups[0].id;
    const container = workspace.containers[0];
    const partition = getContainerPartition(container.id);

    const renamed = renameGroup(workspace, groupId, '工作账号 Renamed', 1_783_200_001_000);

    expect(renamed.groups[0]).toMatchObject({ id: groupId, name: '工作账号 Renamed', updatedAt: 1_783_200_001_000 });
    expect(renamed.containers[0]).toMatchObject({ id: container.id, groupId });
    expect(getContainerPartition(container.id)).toBe(partition);
  });

  it('rejects empty group rename values and unknown groups', () => {
    const workspace = createDefaultWorkspace(1_783_200_000_000);

    expect(() => renameGroup(workspace, workspace.groups[0].id, '   ', 1_783_200_001_000)).toThrow(
      'Group name is required'
    );
    expect(() => renameGroup(workspace, 'missing-group', 'Name', 1_783_200_001_000)).toThrow(
      'Group not found: missing-group'
    );
  });

  it('creates a container inside a specific group with its own default tab and partition', () => {
    const workspace = createDefaultWorkspace(1_783_200_000_000);
    const withGroup = createGroup(workspace, '客户环境', 1_783_200_001_000);
    const groupId = withGroup.groups[1].id;
    const updated = createContainer(withGroup, { groupId, name: 'Client 1', color: '#f5222d' }, 1_783_200_002_000);
    const created = updated.containers.find((container) => container.name === 'Client 1')!;
    const activeTabId = updated.activeTabByContainer[created.id];

    expect(created.groupId).toBe(groupId);
    expect(getContainerPartition(created.id)).toBe(`persist:${created.id}`);
    expect(updated.activeContainerId).toBe(created.id);
    expect(updated.tabs.find((tab) => tab.id === activeTabId)).toMatchObject({
      containerId: created.id,
      url: 'https://www.baidu.com'
    });
  });

  it('moves a container to another group without changing its id, partition, tabs, or active state', () => {
    const workspace = createDefaultWorkspace(1_783_200_000_000);
    const withTargetGroup = createGroup(workspace, '临时复现', 1_783_200_001_000);
    const admin = withTargetGroup.containers[0];
    const targetGroup = withTargetGroup.groups.find((group) => group.name === '临时复现')!;
    const partition = getContainerPartition(admin.id);

    const moved = moveContainerToGroup(withTargetGroup, admin.id, targetGroup.id, 1_783_200_002_000);
    const movedAdmin = moved.containers.find((container) => container.id === admin.id)!;

    expect(movedAdmin).toMatchObject({
      id: admin.id,
      name: admin.name,
      groupId: targetGroup.id,
      order: 0,
      updatedAt: 1_783_200_002_000
    });
    expect(getContainerPartition(movedAdmin.id)).toBe(partition);
    expect(moved.tabs).toEqual(withTargetGroup.tabs);
    expect(moved.activeContainerId).toBe(admin.id);
    expect(moved.activeTabByContainer[admin.id]).toBe(withTargetGroup.activeTabByContainer[admin.id]);
  });

  it('reorders groups without changing container identity or sessions', () => {
    const workspace = createDefaultWorkspace(1_783_200_000_000);
    const withClient = createGroup(workspace, '客户环境', 1_783_200_001_000);
    const withRepro = createGroup(withClient, '临时复现', 1_783_200_002_000);
    const admin = withRepro.containers[0];
    const partition = getContainerPartition(admin.id);

    const reordered = reorderGroups(
      withRepro,
      [withRepro.groups[2].id, withRepro.groups[0].id, withRepro.groups[1].id],
      1_783_200_003_000
    );

    expect(reordered.groups.map((group) => ({ id: group.id, name: group.name, order: group.order }))).toEqual([
      { id: withRepro.groups[2].id, name: '临时复现', order: 0 },
      { id: withRepro.groups[0].id, name: '工作账号', order: 1 },
      { id: withRepro.groups[1].id, name: '客户环境', order: 2 }
    ]);
    expect(reordered.containers.find((container) => container.id === admin.id)).toEqual(admin);
    expect(getContainerPartition(admin.id)).toBe(partition);
    expect(reordered.tabs).toEqual(withRepro.tabs);
    expect(reordered.activeContainerId).toBe(withRepro.activeContainerId);
  });

  it('reorders containers within one group without changing ids, tabs, partitions, or active state', () => {
    const workspace = createDefaultWorkspace(1_783_200_000_000);
    const withClient = createContainer(
      workspace,
      { groupId: 'g_work', name: 'Client 1', color: '#f5222d' },
      1_783_200_001_000
    );
    const withReviewer = createContainer(
      withClient,
      { groupId: 'g_work', name: 'Reviewer', color: '#9c27ff' },
      1_783_200_002_000
    );
    const containers = withReviewer.containers.filter((container) => container.groupId === 'g_work');
    const partitions = new Map(containers.map((container) => [container.id, getContainerPartition(container.id)]));

    const reordered = reorderContainers(
      withReviewer,
      'g_work',
      [containers[2].id, containers[0].id, containers[1].id],
      1_783_200_003_000
    );

    expect(
      reordered.containers
        .filter((container) => container.groupId === 'g_work')
        .sort((first, second) => first.order - second.order)
        .map((container) => ({ id: container.id, name: container.name, order: container.order }))
    ).toEqual([
      { id: containers[2].id, name: 'Reviewer', order: 0 },
      { id: containers[0].id, name: 'Admin', order: 1 },
      { id: containers[1].id, name: 'Client 1', order: 2 }
    ]);
    for (const container of containers) {
      expect(getContainerPartition(container.id)).toBe(partitions.get(container.id));
    }
    expect(reordered.tabs).toEqual(withReviewer.tabs);
    expect(reordered.activeContainerId).toBe(withReviewer.activeContainerId);
    expect(reordered.activeTabByContainer).toEqual(withReviewer.activeTabByContainer);
  });

  it('rejects reorder requests with missing ids, duplicate ids, or containers outside the target group', () => {
    const workspace = createDefaultWorkspace(1_783_200_000_000);
    const withClientGroup = createGroup(workspace, '客户环境', 1_783_200_001_000);
    const withClient = createContainer(
      withClientGroup,
      { groupId: withClientGroup.groups[1].id, name: 'Client 1', color: '#f5222d' },
      1_783_200_002_000
    );

    expect(() => reorderGroups(withClient, [withClient.groups[0].id])).toThrow('Group reorder must include every group exactly once');
    expect(() => reorderGroups(withClient, [withClient.groups[0].id, withClient.groups[0].id])).toThrow(
      'Group reorder must include every group exactly once'
    );
    expect(() => reorderGroups(withClient, [withClient.groups[0].id, 'missing-group'])).toThrow('Group not found: missing-group');
    expect(() => reorderContainers(withClient, 'missing-group', [])).toThrow('Group not found: missing-group');
    expect(() => reorderContainers(withClient, 'g_work', [withClient.containers[0].id, withClient.containers[0].id])).toThrow(
      'Container reorder must include every container in the group exactly once'
    );
    expect(() => reorderContainers(withClient, 'g_work', [withClient.containers[0].id, withClient.containers[1].id])).toThrow(
      `Container does not belong to group g_work: ${withClient.containers[1].id}`
    );
  });

  it('rejects moving a container to an unknown group or moving unknown containers', () => {
    const workspace = createDefaultWorkspace(1_783_200_000_000);
    const withTargetGroup = createGroup(workspace, '临时复现', 1_783_200_001_000);

    expect(() => moveContainerToGroup(withTargetGroup, 'missing-container', withTargetGroup.groups[1].id)).toThrow(
      'Container not found: missing-container'
    );
    expect(() => moveContainerToGroup(withTargetGroup, withTargetGroup.containers[0].id, 'missing-group')).toThrow(
      'Group not found: missing-group'
    );
  });

  it('activates a container by restoring that container active tab', () => {
    const workspace = createDefaultWorkspace(1_783_200_000_000);
    const withContainer = createContainer(
      createGroup(workspace, '客户环境', 1_783_200_001_000),
      { groupId: 'g_1783200001000_1', name: 'Client 1', color: '#f5222d' },
      1_783_200_002_000
    );
    const client = withContainer.containers.find((container) => container.name === 'Client 1')!;
    const reactivatedAdmin = activateContainer(withContainer, workspace.containers[0].id);
    const activeClient = activateContainer(reactivatedAdmin, client.id);

    expect(activeClient.activeContainerId).toBe(client.id);
    expect(activeClient.activeTabByContainer[client.id]).toBe(withContainer.activeTabByContainer[client.id]);
  });

  it('activates and closes tabs inside the current container without deleting the container', () => {
    const workspace = createDefaultWorkspace(1_783_200_000_000);
    const containerId = workspace.containers[0].id;
    const withSecondTab = createTab(workspace, containerId, 'https://example.test/orders', 1_783_200_001_000);
    const firstTabId = workspace.tabs[0].id;
    const secondTabId = withSecondTab.tabs[1].id;

    const activatedFirst = activateTab(withSecondTab, firstTabId);
    const closedSecond = closeTab(activatedFirst, secondTabId, 1_783_200_002_000);
    const closedLast = closeTab(closedSecond, firstTabId, 1_783_200_003_000);

    expect(activatedFirst.activeTabByContainer[containerId]).toBe(firstTabId);
    expect(closedSecond.tabs.map((tab) => tab.id)).toEqual([firstTabId]);
    expect(closedSecond.activeTabByContainer[containerId]).toBe(firstTabId);
    expect(closedLast.containers.some((container) => container.id === containerId)).toBe(true);
    expect(closedLast.tabs).toHaveLength(1);
    expect(closedLast.tabs[0]).toMatchObject({ containerId, url: 'https://www.baidu.com' });
    expect(closedLast.activeTabByContainer[containerId]).toBe(closedLast.tabs[0].id);
  });

  it('updates viewport config for one container without affecting other containers', () => {
    const workspace = createDefaultWorkspace(1_783_200_000_000);
    const withContainer = createContainer(
      createGroup(workspace, '客户环境', 1_783_200_001_000),
      { groupId: 'g_1783200001000_1', name: 'Client 1', color: '#f5222d' },
      1_783_200_002_000
    );
    const admin = withContainer.containers.find((container) => container.name === 'Admin')!;
    const client = withContainer.containers.find((container) => container.name === 'Client 1')!;

    const updated = updateContainerViewport(
      withContainer,
      client.id,
      { presetId: 'iphone_15', width: 393, height: 852, scale: 0.8, rotated: false, fitToWindow: false },
      1_783_200_003_000
    );

    expect(updated.containers.find((container) => container.id === client.id)?.viewport).toEqual({
      presetId: 'iphone_15',
      width: 393,
      height: 852,
      scale: 0.8,
      rotated: false,
      fitToWindow: false
    });
    expect(updated.containers.find((container) => container.id === client.id)?.updatedAt).toBe(1_783_200_003_000);
    expect(updated.containers.find((container) => container.id === admin.id)?.viewport).toEqual(admin.viewport);
  });

  it('updates devtools config for one tab without affecting other tabs in the same container', () => {
    const workspace = createDefaultWorkspace(1_783_200_000_000);
    const withSecondTab = createTab(workspace, workspace.containers[0].id, 'https://example.test/admin-2', 1_783_200_001_000);
    const firstTab = withSecondTab.tabs[0];
    const secondTab = withSecondTab.tabs[1];

    const updated = updateTabDevTools(
      withSecondTab,
      secondTab.id,
      { open: true, dock: 'right', size: 420, lastPanel: 'application' },
      1_783_200_002_000
    );

    expect(updated.tabs.find((tab) => tab.id === secondTab.id)?.devTools).toEqual({
      open: true,
      dock: 'right',
      size: 420,
      lastPanel: 'application'
    });
    expect(updated.tabs.find((tab) => tab.id === secondTab.id)?.updatedAt).toBe(1_783_200_002_000);
    expect(updated.tabs.find((tab) => tab.id === firstTab.id)?.devTools).toEqual(firstTab.devTools);
  });

  it('keeps legacy container devtools updates available for migration compatibility', () => {
    const workspace = createDefaultWorkspace(1_783_200_000_000);
    const withContainer = createContainer(
      createGroup(workspace, '客户环境', 1_783_200_001_000),
      { groupId: 'g_1783200001000_1', name: 'Client 1', color: '#f5222d' },
      1_783_200_002_000
    );
    const admin = withContainer.containers.find((container) => container.name === 'Admin')!;
    const client = withContainer.containers.find((container) => container.name === 'Client 1')!;

    const updated = updateContainerDevTools(
      withContainer,
      client.id,
      { open: true, dock: 'right', size: 420, lastPanel: 'application' },
      1_783_200_003_000
    );

    expect(updated.containers.find((container) => container.id === client.id)?.devTools).toEqual({
      open: true,
      dock: 'right',
      size: 420,
      lastPanel: 'application'
    });
    expect(updated.containers.find((container) => container.id === client.id)?.updatedAt).toBe(1_783_200_003_000);
    expect(updated.containers.find((container) => container.id === admin.id)?.devTools).toEqual(admin.devTools);
  });

  it('persists custom viewport dimensions on the target container', () => {
    const workspace = createDefaultWorkspace(1_783_200_000_000);
    const containerId = workspace.containers[0].id;

    const updated = updateContainerViewport(
      workspace,
      containerId,
      { presetId: 'custom', width: 1366, height: 768 },
      1_783_200_001_000
    );

    expect(updated.containers[0].viewport).toEqual({
      ...workspace.containers[0].viewport,
      presetId: 'custom',
      width: 1366,
      height: 768
    });
    expect(updated.containers[0].updatedAt).toBe(1_783_200_001_000);
  });

  it('rejects invalid viewport dimensions and scale values', () => {
    const workspace = createDefaultWorkspace(1_783_200_000_000);
    const containerId = workspace.containers[0].id;

    expect(() => updateContainerViewport(workspace, containerId, { width: 0 }, 1_783_200_001_000)).toThrow(
      'Viewport width must be greater than 0'
    );
    expect(() => updateContainerViewport(workspace, containerId, { height: -1 }, 1_783_200_001_000)).toThrow(
      'Viewport height must be greater than 0'
    );
    expect(() => updateContainerViewport(workspace, containerId, { scale: 0 }, 1_783_200_001_000)).toThrow(
      'Viewport scale must be between 0.25 and 3'
    );
    expect(() => updateContainerViewport(workspace, containerId, { scale: 3.1 }, 1_783_200_001_000)).toThrow(
      'Viewport scale must be between 0.25 and 3'
    );
  });

  it('updates sidebar UI preferences with width bounds while keeping the sidebar visible', () => {
    const workspace = createDefaultWorkspace(1_783_200_000_000);

    const updated = updateUiPreferences(
      workspace,
      { sidebarWidth: 340, sidebarCollapsed: true },
      1_783_200_001_000
    );

    expect(updated.ui.sidebarWidth).toBe(340);
    expect(updated.ui.sidebarCollapsed).toBe(false);
    expect(updated.ui.statusBarCollapsed).toBe(false);
  });

  it('restores sleep settings, upgrades old preferences and removes deleted exceptions', () => {
    const workspace = createDefaultWorkspace();
    const legacy = JSON.parse(JSON.stringify(workspace));
    delete legacy.ui.deepSleepMinutes;
    delete legacy.ui.keepAwakeContainerIds;
    expect(restoreWorkspaceSnapshot(legacy).ui).toMatchObject({ deepSleepMinutes: 10, keepAwakeContainerIds: [] });
    const pinned = updateUiPreferences(workspace, { deepSleepMinutes: 0, keepAwakeContainerIds: ['c_admin'] });
    expect(restoreWorkspaceSnapshot(pinned).ui).toEqual(pinned.ui);
    expect(deleteContainer(pinned, 'c_admin').ui.keepAwakeContainerIds).toEqual([]);
    expect(() => updateUiPreferences(workspace, { deepSleepMinutes: -1 })).toThrow('Invalid sleep');
  });

  it('records the last saved time in UI preferences', () => {
    const workspace = createDefaultWorkspace(1_783_200_000_000);

    const saved = markWorkspaceSaved(workspace, 1_783_200_001_000);

    expect(saved.ui.lastSavedAt).toBe(1_783_200_001_000);
    expect(workspace.ui.lastSavedAt).toBe(1_783_200_000_000);
  });

  it('rejects sidebar widths outside the supported range', () => {
    const workspace = createDefaultWorkspace(1_783_200_000_000);

    expect(() => updateUiPreferences(workspace, { sidebarWidth: 199 }, 1_783_200_001_000)).toThrow(
      'Sidebar width must be between 200 and 420'
    );
    expect(() => updateUiPreferences(workspace, { sidebarWidth: 421 }, 1_783_200_001_000)).toThrow(
      'Sidebar width must be between 200 and 420'
    );
  });

  it('sets group collapsed state without moving containers or changing partitions', () => {
    const workspace = createDefaultWorkspace(1_783_200_000_000);
    const groupId = workspace.groups[0].id;
    const container = workspace.containers[0];
    const partition = getContainerPartition(container.id);

    const collapsed = setGroupCollapsed(workspace, groupId, true, 1_783_200_001_000);
    const expanded = setGroupCollapsed(collapsed, groupId, false, 1_783_200_002_000);

    expect(collapsed.groups[0]).toMatchObject({ id: groupId, collapsed: true, updatedAt: 1_783_200_001_000 });
    expect(expanded.groups[0]).toMatchObject({ id: groupId, collapsed: false, updatedAt: 1_783_200_002_000 });
    expect(collapsed.containers[0]).toMatchObject({ id: container.id, groupId });
    expect(getContainerPartition(container.id)).toBe(partition);
  });

  it('rejects collapsing an unknown group', () => {
    const workspace = createDefaultWorkspace(1_783_200_000_000);

    expect(() => setGroupCollapsed(workspace, 'missing-group', true, 1_783_200_001_000)).toThrow(
      'Group not found: missing-group'
    );
  });

  it('deletes only empty groups and keeps remaining group order stable', () => {
    const workspace = createDefaultWorkspace(1_783_200_000_000);
    const withEmptyGroup = createGroup(workspace, '空分组', 1_783_200_001_000);
    const emptyGroup = withEmptyGroup.groups.find((group) => group.name === '空分组')!;

    const deleted = deleteGroup(withEmptyGroup, emptyGroup.id, 1_783_200_002_000);

    expect(deleted.groups.map((group) => ({ id: group.id, name: group.name, order: group.order }))).toEqual([
      { id: 'g_work', name: '工作账号', order: 0 }
    ]);
    expect(deleted.containers).toEqual(workspace.containers);
    expect(deleted.tabs).toEqual(workspace.tabs);
  });

  it('rejects deleting non-empty, unknown, and last remaining groups', () => {
    const workspace = createDefaultWorkspace(1_783_200_000_000);

    expect(() => deleteGroup(workspace, workspace.groups[0].id, 1_783_200_001_000)).toThrow(
      'Cannot delete a non-empty group'
    );
    expect(() => deleteGroup(workspace, 'missing-group', 1_783_200_001_000)).toThrow('Group not found: missing-group');

    const emptyOnlyWorkspace = { ...workspace, containers: [], tabs: [], activeContainerId: null, activeTabByContainer: {} };
    expect(() => deleteGroup(emptyOnlyWorkspace, workspace.groups[0].id, 1_783_200_001_000)).toThrow(
      'Cannot delete the last group'
    );
  });

  it('stores bookmarks globally and opens them in the selected container session', () => {
    const workspace = createDefaultWorkspace(1_783_200_000_000);
    const withGroup = createGroup(workspace, '客户环境', 1_783_200_001_000);
    const withClient = createContainer(
      withGroup,
      { groupId: withGroup.groups[1].id, name: 'Client 1', color: '#f5222d' },
      1_783_200_002_000
    );
    const admin = withClient.containers.find((container) => container.name === 'Admin')!;
    const client = withClient.containers.find((container) => container.name === 'Client 1')!;
    const adminPartition = getContainerPartition(admin.id);
    const clientPartition = getContainerPartition(client.id);

    const withBookmark = createBookmark(
      withClient,
      { title: 'Fixture Whoami', url: 'http://127.0.0.1:3000/whoami' },
      1_783_200_003_000
    );
    const bookmark = withBookmark.bookmarks[0];

    expect(bookmark).toEqual({
      id: 'b_1783200003000_0',
      title: 'Fixture Whoami',
      url: 'http://127.0.0.1:3000/whoami',
      createdAt: 1_783_200_003_000,
      updatedAt: 1_783_200_003_000
    });
    expect('containerId' in bookmark).toBe(false);

    const opened = openBookmarkInContainer(withBookmark, bookmark.id, client.id, 1_783_200_004_000);
    const activeClientTabBefore = withBookmark.activeTabByContainer[client.id];
    const openedTab = opened.tabs.find((tab) => tab.id === opened.activeTabByContainer[client.id])!;

    expect(opened.activeContainerId).toBe(client.id);
    expect(opened.tabs).toHaveLength(withBookmark.tabs.length);
    expect(opened.activeTabByContainer[client.id]).toBe(activeClientTabBefore);
    expect(openedTab).toMatchObject({
      containerId: client.id,
      url: 'http://127.0.0.1:3000/whoami',
      title: '127.0.0.1'
    });
    expect(getContainerPartition(admin.id)).toBe(adminPartition);
    expect(getContainerPartition(client.id)).toBe(clientPartition);
  });

  it('creates, reads, updates, deduplicates, and deletes global bookmarks', () => {
    const workspace = createDefaultWorkspace(1_783_200_000_000);
    const first = createBookmark(
      workspace,
      { title: 'Docs', url: 'docs.example.test/guide', favicon: 'data:image/png;base64,one' },
      1_783_200_001_000
    );
    const bookmark = first.bookmarks[0];

    expect(bookmark).toEqual({
      id: 'b_1783200001000_0',
      title: 'Docs',
      url: 'https://docs.example.test/guide',
      favicon: 'data:image/png;base64,one',
      createdAt: 1_783_200_001_000,
      updatedAt: 1_783_200_001_000
    });
    expect('containerId' in bookmark).toBe(false);

    const deduped = createBookmark(
      first,
      { title: 'Docs Updated By URL', url: 'https://docs.example.test/guide' },
      1_783_200_002_000
    );

    expect(deduped.bookmarks).toHaveLength(1);
    expect(deduped.bookmarks[0]).toMatchObject({
      id: bookmark.id,
      title: 'Docs Updated By URL',
      url: 'https://docs.example.test/guide',
      createdAt: 1_783_200_001_000,
      updatedAt: 1_783_200_002_000
    });

    const withSecond = createBookmark(
      deduped,
      { title: 'Console', url: 'https://dev.example.test/console' },
      1_783_200_003_000
    );
    const edited = updateBookmark(
      withSecond,
      bookmark.id,
      { title: 'Docs Final', url: 'https://docs.example.test/final', favicon: null },
      1_783_200_004_000
    );

    expect(edited.bookmarks[0]).toEqual({
      id: bookmark.id,
      title: 'Docs Final',
      url: 'https://docs.example.test/final',
      createdAt: 1_783_200_001_000,
      updatedAt: 1_783_200_004_000
    });
    expect(() =>
      updateBookmark(
        edited,
        bookmark.id,
        { url: 'https://dev.example.test/console' },
        1_783_200_005_000
      )
    ).toThrow('Bookmark URL already exists: https://dev.example.test/console');

    const deleted = deleteBookmark(edited, bookmark.id);

    expect(deleted.bookmarks).toHaveLength(1);
    expect(deleted.bookmarks[0].url).toBe('https://dev.example.test/console');
    expect(() => deleteBookmark(deleted, bookmark.id)).toThrow(`Bookmark not found: ${bookmark.id}`);
  });

  it('records granted site permissions inside the target container only', () => {
    const workspace = createDefaultWorkspace(1_783_200_000_000);
    const withClient = createContainer(
      workspace,
      { groupId: workspace.groups[0].id, name: 'Permission Tester', color: '#ff6a00' },
      1_783_200_001_000
    );
    const admin = withClient.containers.find((container) => container.name === 'Admin')!;
    const tester = withClient.containers.find((container) => container.name === 'Permission Tester')!;

    const granted = recordContainerSitePermission(
      withClient,
      tester.id,
      'http://127.0.0.1:3000',
      'notifications',
      1_783_200_002_000
    );

    const updatedAdmin = granted.containers.find((container) => container.id === admin.id)!;
    const updatedTester = granted.containers.find((container) => container.id === tester.id)!;

    expect(updatedAdmin.permissions.sitePermissions).toEqual({});
    expect(updatedTester.permissions).toMatchObject({
      defaultPolicy: 'allow',
      sitePermissions: {
        'http://127.0.0.1:3000': {
          notifications: 'allow'
        }
      },
      updatedAt: 1_783_200_002_000
    });
  });

  it('stores extension installs globally with default internal permissions and mutable enabled state', () => {
    const workspace = createDefaultWorkspace(1_783_200_000_000);
    const installed = createExtensionInstall(
      workspace,
      {
        id: 'e_fixture',
        name: 'Fixture Password Helper',
        version: '1.0.0',
        sourceType: 'unpacked',
        managedPath: 'C:/tmp/fixture-extension',
        action: { defaultTitle: 'Fixture Password Helper', defaultPopup: 'popup.html' },
        permissions: ['storage'],
        hostPermissions: ['<all_urls>']
      },
      1_783_200_001_000
    );

    expect(installed.extensions).toEqual([
      {
        id: 'e_fixture',
        name: 'Fixture Password Helper',
        version: '1.0.0',
        sourceType: 'unpacked',
        managedPath: 'C:/tmp/fixture-extension',
        action: { defaultTitle: 'Fixture Password Helper', defaultPopup: 'popup.html' },
        enabled: true,
        pinned: true,
        installScope: { type: 'all-containers' },
        grantedPermissions: ['storage'],
        grantedHostPermissions: ['<all_urls>'],
        compatibility: 'unknown',
        createdAt: 1_783_200_001_000,
        updatedAt: 1_783_200_001_000
      }
    ]);

    const disabled = setExtensionEnabled(installed, 'e_fixture', false, 1_783_200_002_000);
    expect(disabled.extensions[0]).toMatchObject({ enabled: false, updatedAt: 1_783_200_002_000 });

    const unpinned = setExtensionPinned(disabled, 'e_fixture', false, 1_783_200_003_000);
    expect(unpinned.extensions[0]).toMatchObject({ pinned: false, updatedAt: 1_783_200_003_000 });

    const removed = removeExtensionInstall(unpinned, 'e_fixture');
    expect(removed.extensions).toEqual([]);
  });

  it('updates an installed extension in place while preserving its stable managed path and scope', () => {
    const workspace = createDefaultWorkspace(1_783_200_000_000);
    const withClient = createContainer(
      workspace,
      { groupId: workspace.groups[0].id, name: 'Extension Client', color: '#ff6a00' },
      1_783_200_001_000
    );
    const client = withClient.containers.find((container) => container.name === 'Extension Client')!;
    const installed = createExtensionInstall(
      withClient,
      {
        id: 'e_fixture',
        runtimeExtensionId: 'runtime_fixture',
        name: 'Fixture Password Helper',
        version: '1.0.0',
        sourceType: 'unpacked',
        managedPath: 'C:/tmp/fixture-extension',
        permissions: ['storage'],
        hostPermissions: ['<all_urls>']
      },
      1_783_200_002_000
    );
    const scoped = setExtensionScope(
      installed,
      'e_fixture',
      { type: 'selected-containers', containerIds: [client.id] },
      1_783_200_003_000
    );

    const updated = updateExtensionInstall(
      scoped,
      {
        id: 'e_fixture',
        runtimeExtensionId: 'runtime_fixture_updated',
        name: 'Fixture Password Helper',
        version: '1.1.0',
        sourceType: 'unpacked',
        managedPath: 'C:/tmp/fixture-extension',
        permissions: ['storage', 'tabs', 'tabs'],
        hostPermissions: ['<all_urls>', 'https://example.com/*']
      },
      1_783_200_004_000
    );

    expect(updated.extensions).toHaveLength(1);
    expect(updated.extensions[0]).toMatchObject({
      id: 'e_fixture',
      runtimeExtensionId: 'runtime_fixture_updated',
      version: '1.1.0',
      managedPath: 'C:/tmp/fixture-extension',
      enabled: true,
      pinned: true,
      installScope: { type: 'selected-containers', containerIds: [client.id] },
      grantedPermissions: ['storage', 'tabs'],
      grantedHostPermissions: ['<all_urls>', 'https://example.com/*'],
      createdAt: 1_783_200_002_000,
      updatedAt: 1_783_200_004_000
    });
  });

  it('validates extension selected container scope and records compatibility outcomes', () => {
    const workspace = createDefaultWorkspace(1_783_200_000_000);
    const installed = createExtensionInstall(
      workspace,
      {
        id: 'e_bitwarden',
        name: 'Bitwarden Password Manager',
        version: '2026.6.1',
        sourceType: 'unpacked',
        managedPath: 'C:/tmp/bitwarden',
        permissions: ['storage'],
        hostPermissions: ['<all_urls>']
      },
      1_783_200_001_000
    );
    const activeContainerId = installed.activeContainerId!;

    expect(() =>
      setExtensionScope(installed, 'e_bitwarden', { type: 'selected-containers', containerIds: [] }, 1_783_200_002_000)
    ).toThrow('Extension selected container scope must include at least one container');
    expect(() =>
      setExtensionScope(installed, 'e_bitwarden', { type: 'selected-containers', containerIds: ['missing'] }, 1_783_200_002_000)
    ).toThrow('Container not found: missing');

    const scoped = setExtensionScope(
      installed,
      'e_bitwarden',
      { type: 'selected-containers', containerIds: [activeContainerId, activeContainerId] },
      1_783_200_002_000
    );
    const recorded = setExtensionCompatibilityRecord(
      scoped,
      'e_bitwarden',
      {
        extensionName: 'Bitwarden Password Manager',
        requestedVersion: '2026.6.1',
        testedVersion: '2026.6.1',
        testedAt: 1_783_200_003_000,
        result: 'partial',
        testedElectronVersion: '43.0.0',
        testedChromiumVersion: '142.0.0.0',
        installSource: 'unpacked',
        passedScenarios: ['install', 'popup'],
        failedScenarios: [
          {
            scenario: 'native messaging desktop unlock',
            missingApi: 'chrome.runtime.connectNative',
            symptom: 'desktop unlock unavailable',
            impact: '用户需要在各容器内手动解锁',
            workaround: '使用主密码或 PIN 解锁'
          }
        ],
        notes: 'Bitwarden vault data is never serialized into workspace files.'
      },
      1_783_200_004_000
    );

    expect(recorded.extensions[0]).toMatchObject({
      compatibility: 'partial',
      installScope: { type: 'selected-containers', containerIds: [activeContainerId] },
      compatibilityRecord: {
        result: 'partial',
        passedScenarios: ['install', 'popup'],
        failedScenarios: [{ missingApi: 'chrome.runtime.connectNative' }]
      },
      updatedAt: 1_783_200_004_000
    });
  });

  it('clears a container data boundary without deleting its configuration or tabs', () => {
    const workspace = createDefaultWorkspace(1_783_200_000_000);
    const withGroup = createGroup(workspace, '客户环境', 1_783_200_001_000);
    const withClient = createContainer(
      withGroup,
      { groupId: withGroup.groups[1].id, name: 'Client 1', color: '#f5222d' },
      1_783_200_002_000
    );
    const client = withClient.containers.find((container) => container.name === 'Client 1')!;
    const clientTabs = withClient.tabs.filter((tab) => tab.containerId === client.id);
    const clientPartition = getContainerPartition(client.id);

    const cleared = clearContainerData(withClient, client.id, 1_783_200_003_000);
    const clearedClient = cleared.containers.find((container) => container.id === client.id)!;

    expect(clearedClient).toMatchObject({
      id: client.id,
      groupId: client.groupId,
      name: client.name,
      color: client.color,
      viewport: client.viewport,
      devTools: client.devTools,
      updatedAt: 1_783_200_003_000
    });
    expect(cleared.tabs.filter((tab) => tab.containerId === client.id)).toEqual(clientTabs);
    expect(cleared.activeContainerId).toBe(withClient.activeContainerId);
    expect(cleared.activeTabByContainer[client.id]).toBe(withClient.activeTabByContainer[client.id]);
    expect(getContainerPartition(client.id)).toBe(clientPartition);
  });

  it('deletes a container and its tabs without deleting the group or reviving restore mappings', () => {
    const workspace = createDefaultWorkspace(1_783_200_000_000);
    const withGroup = createGroup(workspace, '客户环境', 1_783_200_001_000);
    const withClient = createContainer(
      withGroup,
      { groupId: withGroup.groups[1].id, name: 'Client 1', color: '#f5222d' },
      1_783_200_002_000
    );
    const withClientSecondTab = createTab(withClient, withClient.activeContainerId!, 'https://example.test', 1_783_200_003_000);
    const admin = withClientSecondTab.containers.find((container) => container.name === 'Admin')!;
    const client = withClientSecondTab.containers.find((container) => container.name === 'Client 1')!;

    const deleted = deleteContainer(withClientSecondTab, client.id, 1_783_200_004_000);

    expect(deleted.groups.some((group) => group.id === client.groupId)).toBe(true);
    expect(deleted.containers.some((container) => container.id === client.id)).toBe(false);
    expect(deleted.tabs.some((tab) => tab.containerId === client.id)).toBe(false);
    expect(deleted.activeTabByContainer[client.id]).toBeUndefined();
    expect(deleted.activeContainerId).toBe(admin.id);
    expect(deleted.activeTabByContainer[admin.id]).toBe(withClientSecondTab.activeTabByContainer[admin.id]);
    expect(() => deleteContainer(deleted, client.id, 1_783_200_005_000)).toThrow(`Container not found: ${client.id}`);
  });
});
