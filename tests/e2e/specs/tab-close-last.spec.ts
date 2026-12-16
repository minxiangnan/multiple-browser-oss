import { chromium, expect, test } from '@playwright/test';
import type { Browser, Page } from '@playwright/test';
import type { TestStateSnapshot } from '../../../src/main/ipc/testIpc';
import { startFixtureServer } from '../fixtures/server';
import { getCompiledAppExePath, getFreePort, killProcessTree, launchCompiledApp, waitForCdp } from '../helpers/launchApp';
import { createTestUserDataDir, removeTestUserDataDir } from '../helpers/userData';

test('keeps the container and persistent session when the last tab is closed', async () => {
  const userDataDir = createTestUserDataDir('multi-browser-close-last-tab');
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

    const initial = await getSnapshot(shell);
    const adminId = initial.activeContainerId;
    if (!adminId) {
      throw new Error('Expected default Admin container to be active');
    }
    await expect(shell.locator('.topTab')).toHaveCount(1);

    await navigateActiveTab(shell, browser, `${fixtureServer.baseUrl}/login?user=close_last_admin`);
    const whoamiBefore = await navigateActiveTab(shell, browser, `${fixtureServer.baseUrl}/whoami?stage=before-close`);
    await expect.poll(() => readWhoami(whoamiBefore)).toMatchObject({
      cookieUser: 'close_last_admin',
      localUser: 'close_last_admin'
    });
    const beforeClose = await getSnapshot(shell);
    expect(countContainerTabs(beforeClose, adminId)).toBe(1);

    await shell.locator('.topTab').first().getByTitle('关闭标签页').click();
    await expect(shell.locator('.topTab')).toHaveCount(1);
    await expect(shell.locator('.containerRow').filter({ hasText: 'Admin' })).toBeVisible();
    await expect(shell.locator('.containerRow').filter({ hasText: 'Admin' })).toContainText('1');

    const afterClose = await getSnapshot(shell);
    const adminTabs = afterClose.tabs.filter((tab) => tab.containerId === adminId);
    expect(afterClose.containers.some((container) => container.id === adminId)).toBe(true);
    expect(adminTabs).toHaveLength(1);
    expect(adminTabs[0]).toMatchObject({ containerId: adminId, url: 'https://www.baidu.com' });
    expect(afterClose.activeTabByContainer[adminId]).toBe(adminTabs[0].id);

    const partition = await shell.evaluate(async (containerId) => window.multiBrowser.testGetPartitionSummary?.({ containerId }), adminId);
    expect(partition).toMatchObject({
      containerId: adminId,
      partition: `persist:${adminId}`,
      storagePathAvailable: true
    });
    expect(partition?.cookieNames).toEqual(expect.arrayContaining(['mb_user']));

    const whoamiAfter = await navigateActiveTab(shell, browser, `${fixtureServer.baseUrl}/whoami?stage=after-close`);
    await expect.poll(() => readWhoami(whoamiAfter)).toMatchObject({
      cookieUser: 'close_last_admin',
      localUser: 'close_last_admin'
    });
    await expect(shell.locator('.topTab')).toHaveCount(1);
    await shell.screenshot({ path: 'tests/artifacts/e2e-032-close-last-tab.png', fullPage: true });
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
  await expect.poll(() => activeTabUrl(shell), { timeout: 30_000 }).toBe(url);
  return waitForTabPage(browser, url);
}

async function waitForRendererPage(browser: Browser): Promise<Page> {
  const deadline = Date.now() + 60_000;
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

async function getSnapshot(shell: Page): Promise<TestStateSnapshot> {
  const state = await shell.evaluate(async () => window.multiBrowser.testGetStateSnapshot?.());
  if (!state) {
    throw new Error('Expected E2E state snapshot');
  }
  return state;
}

function countContainerTabs(snapshot: TestStateSnapshot, containerId: string): number {
  return snapshot.tabs.filter((tab) => tab.containerId === containerId).length;
}

async function activeTabUrl(shell: Page): Promise<string | null> {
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
