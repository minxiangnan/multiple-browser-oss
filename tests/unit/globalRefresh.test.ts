import { describe, expect, it } from 'vitest';
import { createDefaultWorkspace, createGlobalRefreshPlan, createTab, markRefreshResult } from '../../src/main/domain/workspace';

describe('global refresh domain', () => {
  it('plans refreshes for every tab without changing active container or active tab', () => {
    const workspace = createDefaultWorkspace(1_783_200_000_000);
    const containerId = workspace.containers[0].id;
    const withTabs = createTab(
      createTab(workspace, containerId, 'https://example.test/orders', 1_783_200_001_000),
      containerId,
      'https://example.test/users',
      1_783_200_002_000
    );

    const activeTabBefore = withTabs.activeTabByContainer[containerId];
    const plan = createGlobalRefreshPlan(withTabs, 1_783_200_003_000);

    expect(plan.totalTabs).toBe(3);
    expect(plan.running).toBe(true);
    expect(withTabs.activeContainerId).toBe(containerId);
    expect(withTabs.activeTabByContainer[containerId]).toBe(activeTabBefore);
  });

  it('records refresh failures without stopping the overall refresh result', () => {
    const workspace = createDefaultWorkspace(1_783_200_000_000);
    const plan = createGlobalRefreshPlan(workspace, 1_783_200_001_000);
    const tab = workspace.tabs[0];

    const result = markRefreshResult(plan, tab, { ok: false, reason: 'net::ERR_FAILED' }, 1_783_200_002_000);

    expect(result.running).toBe(false);
    expect(result.refreshedTabs).toBe(0);
    expect(result.failedTabs).toEqual([
      { tabId: tab.id, containerId: tab.containerId, url: tab.url, reason: 'net::ERR_FAILED' }
    ]);
  });
});
