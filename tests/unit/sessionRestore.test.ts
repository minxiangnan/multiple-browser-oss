import { describe, expect, it } from 'vitest';
import {
  createDefaultWorkspace,
  createContainer,
  createTab,
  restoreWorkspaceSnapshot,
  serializeWorkspaceForRestore,
  updateTabDevTools
} from '../../src/main/domain/workspace';

describe('session restore domain', () => {
  it('does not resume a vanished refresh queue or stale native navigation on restart', () => {
    const workspace = createDefaultWorkspace();
    workspace.globalRefresh = { running: true, startedAt: 1, totalTabs: 1, refreshedTabs: 0, failedTabs: [] };
    workspace.tabs[0].isLoading = true;
    workspace.tabs[0].navigation.canNavigateBack = true;
    const restored = restoreWorkspaceSnapshot(workspace);
    expect(restored.globalRefresh).toBeNull();
    expect(restored.tabs[0]).toMatchObject({ isLoading: false, navigation: { canNavigateBack: false, canNavigateForward: false } });
  });

  it('repairs an active tab pointing into another container', () => {
    const workspace = createContainer(createDefaultWorkspace(), { groupId: 'g_work', name: 'QA', color: '#ff6600' });
    const [first, second] = workspace.tabs;
    workspace.activeTabByContainer[first.containerId] = second.id;
    const restored = restoreWorkspaceSnapshot(workspace);
    expect(restored.activeTabByContainer[first.containerId]).toBe(first.id);
  });

  it('serializes and restores groups, containers, tabs, urls, and active state', () => {
    const workspace = createDefaultWorkspace(1_783_200_000_000);
    const containerId = workspace.containers[0].id;
    const withSecondTab = createTab(workspace, containerId, 'https://example.test/dashboard', 1_783_200_001_000);

    const snapshot = serializeWorkspaceForRestore(withSecondTab);
    const restored = restoreWorkspaceSnapshot(snapshot);

    expect(restored.groups.map((group) => group.name)).toEqual(['工作账号']);
    expect(restored.containers.map((container) => container.id)).toEqual([containerId]);
    expect(restored.tabs.map((tab) => tab.url)).toEqual(['https://www.baidu.com', 'https://example.test/dashboard']);
    expect(restored.activeContainerId).toBe(containerId);
    expect(restored.activeTabByContainer[containerId]).toBe(withSecondTab.tabs[1].id);
  });

  it('serializes and restores independent DevTools config per tab', () => {
    const workspace = createDefaultWorkspace(1_783_200_000_000);
    const containerId = workspace.containers[0].id;
    const withSecondTab = createTab(workspace, containerId, 'https://example.test/dashboard', 1_783_200_001_000);
    const firstTabId = withSecondTab.tabs[0].id;
    const secondTabId = withSecondTab.tabs[1].id;
    const withFirstRight = updateTabDevTools(withSecondTab, firstTabId, { open: true, dock: 'right', size: 360 }, 1_783_200_002_000);
    const withSecondBottom = updateTabDevTools(withFirstRight, secondTabId, { open: false, dock: 'bottom', size: 500 }, 1_783_200_003_000);

    const restored = restoreWorkspaceSnapshot(serializeWorkspaceForRestore(withSecondBottom));

    expect(restored.tabs.find((tab) => tab.id === firstTabId)?.devTools).toEqual({ open: true, dock: 'right', size: 360 });
    expect(restored.tabs.find((tab) => tab.id === secondTabId)?.devTools).toEqual({ open: false, dock: 'bottom', size: 500 });
  });
});
