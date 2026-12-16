import { chromium, expect, test } from '@playwright/test';
import type { Browser, Page } from '@playwright/test';
import type { TestStateSnapshot } from '../../../src/main/ipc/testIpc';
import { startFixtureServer } from '../fixtures/server';
import { getCompiledAppExePath, getFreePort, killProcessTree, launchCompiledApp, waitForCdp } from '../helpers/launchApp';
import { createTestUserDataDir, removeTestUserDataDir } from '../helpers/userData';

test('refreshes every tab in every container without changing active state or clearing sessions', async () => {
  const userDataDir = createTestUserDataDir('multi-browser-global-refresh');
  const fixtureServer = await startFixtureServer();
  const exePath = getCompiledAppExePath();
  const cdpPort = await getFreePort();
  const appProcess = launchCompiledApp({
    exePath,
    cdpPort,
    userDataDir,
    fixtureBaseUrl: fixtureServer.baseUrl
  });
  let browser: Browser | null = null;

  try {
    await waitForCdp(cdpPort, appProcess);
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`);
    const shell = await waitForRendererPage(browser);
    await expect(shell.getByText('Multi Browser')).toBeVisible();

    const adminId = await getActiveContainerId(shell);
    if (!adminId) {
      throw new Error('Expected Admin container');
    }
    const adminLoginUrl = `${fixtureServer.baseUrl}/login?user=refresh_admin`;
    await navigateActiveTab(shell, browser, adminLoginUrl);
    const adminLoginTabId = await getActiveTabId(shell);
    const adminSlowUrl = `${fixtureServer.baseUrl}/slow?ms=10000`;
    await shell.evaluate(async (url) => window.multiBrowser.createActiveTab(url), adminSlowUrl);
    await waitForActiveTabUrl(shell, adminSlowUrl);

    const clientId = await shell.evaluate(async () => {
      const workspace = await window.multiBrowser.createContainer({ groupId: 'g_work', name: 'Refresh Client', color: '#ff6a00' });
      return workspace?.activeContainerId ?? null;
    });
    if (!clientId) {
      throw new Error('Expected Refresh Client container');
    }
    const clientLoginUrl = `${fixtureServer.baseUrl}/login?user=refresh_client`;
    await navigateActiveTab(shell, browser, clientLoginUrl);
    await shell.evaluate(async (containerId) => window.multiBrowser.activateContainer(containerId), adminId);
    if (adminLoginTabId) {
      await shell.evaluate(async (tabId) => window.multiBrowser.activateTab(tabId), adminLoginTabId);
    }
    const beforeRefresh = await getSnapshot(shell);

    await shell.getByTitle('刷新全部容器的全部 tab').click();
    const refreshDialog = shell.getByRole('dialog', { name: '刷新全部标签' });
    await expect(refreshDialog).toBeVisible();
    await expect(refreshDialog).toContainText(String(beforeRefresh.tabs.length));
    await refreshDialog.getByRole('button', { name: '开始刷新' }).click();
    await expect(refreshDialog.getByRole('progressbar', { name: '刷新进度' })).toBeVisible();

    const runningRefreshState = await waitForRefreshRunning(shell);
    expect(runningRefreshState.totalTabs).toBe(beforeRefresh.tabs.length);
    expect(runningRefreshState.refreshedTabs + runningRefreshState.failedTabs.length).toBeLessThan(
      runningRefreshState.totalTabs
    );

    const refreshState = await waitForRefreshComplete(shell);
    expect(refreshState).toMatchObject({
      totalTabs: beforeRefresh.tabs.length,
      refreshedTabs: beforeRefresh.tabs.length,
      failedTabs: [],
      running: false
    });
    await expect(refreshDialog).toContainText('刷新完成');
    await expect(shell.locator('.refreshToast')).toContainText(`已刷新 ${beforeRefresh.tabs.length}/${beforeRefresh.tabs.length}`);

    const afterRefresh = await getSnapshot(shell);
    expect(afterRefresh.activeContainerId).toBe(beforeRefresh.activeContainerId);
    expect(afterRefresh.activeTabByContainer).toEqual(beforeRefresh.activeTabByContainer);

    await navigateActiveTab(shell, browser, `${fixtureServer.baseUrl}/whoami?slot=refresh-admin`);
    const adminWhoami = await waitForTabPage(browser, `${fixtureServer.baseUrl}/whoami?slot=refresh-admin`);
    await expect.poll(() => readWhoami(adminWhoami)).toMatchObject({
      cookieUser: 'refresh_admin',
      localUser: 'refresh_admin'
    });

    await shell.evaluate(async (containerId) => window.multiBrowser.activateContainer(containerId), clientId);
    await navigateActiveTab(shell, browser, `${fixtureServer.baseUrl}/whoami?slot=refresh-client`);
    const clientWhoami = await waitForTabPage(browser, `${fixtureServer.baseUrl}/whoami?slot=refresh-client`);
    await expect.poll(() => readWhoami(clientWhoami)).toMatchObject({
      cookieUser: 'refresh_client',
      localUser: 'refresh_client'
    });
  } finally {
    await browser?.close().catch(() => undefined);
    await killProcessTree(appProcess);
    await fixtureServer.close();
    await removeTestUserDataDir(userDataDir);
  }
});

async function navigateActiveTab(shell: Page, browser: Browser, url: string): Promise<Page> {
  await shell.getByRole('textbox', { name: '地址栏' }).fill(url);
  await shell.getByRole('textbox', { name: '地址栏' }).press('Enter');
  await waitForActiveTabUrl(shell, url);
  return waitForTabPage(browser, url);
}

async function waitForRefreshRunning(shell: Page): Promise<NonNullable<TestStateSnapshot['globalRefresh']>> {
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    const snapshot = await getSnapshot(shell);
    const state = snapshot.globalRefresh;
    if (state?.running && state.refreshedTabs + state.failedTabs.length < state.totalTabs) {
      return state;
    }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 40));
  }
  throw new Error('Expected global refresh to enter an in-progress state before completion');
}

async function waitForRefreshComplete(shell: Page): Promise<NonNullable<TestStateSnapshot['globalRefresh']>> {
  await expect
    .poll(async () => (await getSnapshot(shell)).globalRefresh, { timeout: 15_000 })
    .toMatchObject({ running: false });
  const snapshot = await getSnapshot(shell);
  if (!snapshot.globalRefresh) {
    throw new Error('Expected global refresh state');
  }
  return snapshot.globalRefresh;
}

async function waitForRendererPage(browser: Browser): Promise<Page> {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    for (const context of browser.contexts()) {
      for (const page of context.pages()) {
        if (!page.url().startsWith('devtools://') && !page.url().startsWith('http')) {
          await page.waitForLoadState('domcontentloaded').catch(() => undefined);
          return page;
        }
      }
    }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 250));
  }
  throw new Error('Timed out waiting for renderer page from compiled app');
}

async function waitForTabPage(browser: Browser, expectedUrl: string): Promise<Page> {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    for (const context of browser.contexts()) {
      for (const page of context.pages()) {
        if (page.url() === expectedUrl) {
          await page.waitForLoadState('domcontentloaded').catch(() => undefined);
          return page;
        }
      }
    }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 250));
  }
  throw new Error(`Timed out waiting for tab page: ${expectedUrl}`);
}

async function waitForActiveTabUrl(shell: Page, expectedUrl: string): Promise<void> {
  await expect.poll(async () => getActiveTabUrl(shell), { timeout: 30_000 }).toBe(expectedUrl);
}

async function getSnapshot(shell: Page): Promise<TestStateSnapshot> {
  const state = await shell.evaluate(async () => window.multiBrowser.testGetStateSnapshot?.());
  if (!state) {
    throw new Error('Expected E2E state snapshot');
  }
  return state;
}

async function getActiveContainerId(shell: Page): Promise<string | null> {
  return (await getSnapshot(shell)).activeContainerId;
}

async function getActiveTabId(shell: Page): Promise<string | null> {
  const snapshot = await getSnapshot(shell);
  if (!snapshot.activeContainerId) {
    return null;
  }
  return snapshot.activeTabByContainer[snapshot.activeContainerId] ?? null;
}

async function getActiveTabUrl(shell: Page): Promise<string | null> {
  const snapshot = await getSnapshot(shell);
  if (!snapshot.activeContainerId) {
    return null;
  }
  const activeTabId = snapshot.activeTabByContainer[snapshot.activeContainerId];
  return snapshot.tabs.find((tab) => tab.id === activeTabId)?.url ?? null;
}

async function readWhoami(page: Page): Promise<{ cookieUser: string; localUser: string }> {
  return page.evaluate(() => ({
    cookieUser: document.querySelector('#cookie-user')?.textContent ?? '',
    localUser: document.querySelector('#local-user')?.textContent ?? ''
  }));
}
