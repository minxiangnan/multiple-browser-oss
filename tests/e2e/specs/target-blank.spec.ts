import { chromium, expect, test } from '@playwright/test';
import type { Browser, Page } from '@playwright/test';
import type { TestStateSnapshot } from '../../../src/main/ipc/testIpc';
import { startFixtureServer } from '../fixtures/server';
import { getCompiledAppExePath, getFreePort, killProcessTree, launchCompiledApp, waitForCdp } from '../helpers/launchApp';
import { createTestUserDataDir, removeTestUserDataDir } from '../helpers/userData';

test('opens target blank and window.open pages as new tabs in the current container', async () => {
  const cdpPort = await getFreePort();
  const fixturePort = await getFreePort();
  const userDataDir = createTestUserDataDir('multi-browser-target-blank');
  const fixtureServer = await startFixtureServer({ port: fixturePort });
  const appProcess = launchCompiledApp({
    exePath: getCompiledAppExePath(),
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

    const initialState = await getSnapshot(shell);
    const adminId = initialState.activeContainerId;
    if (!adminId) {
      throw new Error('Expected an active default container');
    }
    const initialAdminTabCount = countContainerTabs(initialState, adminId);

    const targetBlankPage = await navigateActiveTab(shell, browser, `${fixtureServer.baseUrl}/target-blank`);
    await targetBlankPage.locator('#target-blank-link').click();
    const targetBlankUrl = `${fixtureServer.baseUrl}/opened?source=target-blank`;
    await waitForTabPage(browser, targetBlankUrl);
    await expect.poll(async () => activeTabUrl(shell)).toBe(targetBlankUrl);
    const afterTargetBlank = await getSnapshot(shell);
    expect(afterTargetBlank.activeContainerId).toBe(adminId);
    expect(countContainerTabs(afterTargetBlank, adminId)).toBe(initialAdminTabCount + 1);
    expect(activeTab(afterTargetBlank)?.containerId).toBe(adminId);
    expect(activeTab(afterTargetBlank)?.url).toBe(targetBlankUrl);
    const adminPartition = await shell.evaluate(async (containerId) => window.multiBrowser.testGetPartitionSummary?.({ containerId }), adminId);
    expect(adminPartition?.partition).toBe(`persist:${adminId}`);

    const newWindowPage = await navigateActiveTab(shell, browser, `${fixtureServer.baseUrl}/new-window`);
    const beforeWindowOpen = await getSnapshot(shell);
    await newWindowPage.locator('#window-open-button').click();
    const windowOpenUrl = `${fixtureServer.baseUrl}/opened?source=window-open`;
    const child = await waitForTabPage(browser, windowOpenUrl);
    await expect.poll(async () => activeTabUrl(shell)).toBe(windowOpenUrl);
    const afterWindowOpen = await getSnapshot(shell);
    expect(afterWindowOpen.activeContainerId).toBe(adminId);
    expect(countContainerTabs(afterWindowOpen, adminId)).toBe(countContainerTabs(beforeWindowOpen, adminId) + 1);
    expect(activeTab(afterWindowOpen)?.containerId).toBe(adminId);
    expect(activeTab(afterWindowOpen)?.url).toBe(windowOpenUrl);
    expect(await countShellPages(browser)).toBe(1);
    await child.evaluate(() => {
      const back = document.createElement('button');
      back.textContent = '返回应用';
      back.onclick = () => window.close();
      document.body.prepend(back);
    });
    await child.getByText('返回应用').click();
    await expect.poll(() => activeTabUrl(shell)).toBe(newWindowPage.url());

    const other = await shell.evaluate(() => window.multiBrowser.createContainer({ groupId: 'g_work', name: 'Foreground' }));
    const foreground = await navigateActiveTab(shell, browser, `${fixtureServer.baseUrl}/title?name=Foreground`);
    const foregroundId = other!.activeContainerId!;
    const selectedTab = (await getSnapshot(shell)).activeTabByContainer[foregroundId];
    await foreground.evaluate(() => document.body.prepend(document.createElement('input')));
    const input = foreground.locator('input').first();
    await input.click();
    await foreground.keyboard.type('before');
    await newWindowPage.evaluate(() => {
      for (let i = 0; i < 100; i++) document.title = `Background ${i}`;
    });
    await foreground.keyboard.type('during');
    await expect.poll(async () => (await getSnapshot(shell)).tabs.some((tab) => tab.title === 'Background 99')).toBe(true);
    const delayedUrl = `${fixtureServer.baseUrl}/opened?source=delayed`;
    await newWindowPage.evaluate((url) => {
      history.pushState({}, '', '/background');
      document.title = 'Background';
      window.open(url, '_blank');
    }, delayedUrl);
    await expect.poll(async () => (await getSnapshot(shell)).tabs.some((tab) => tab.url === delayedUrl && tab.containerId === adminId)).toBe(true);
    await newWindowPage.evaluate(() => location.assign('/redirect-title?name=BackgroundDone'));
    await expect.poll(async () => (await getSnapshot(shell)).tabs.some((tab) =>
      tab.containerId === adminId && tab.url.endsWith('/title?name=BackgroundDone'))).toBe(true);
    await foreground.keyboard.type('after');
    await expect(input).toHaveValue('beforeduringafter');
    const latest = await getSnapshot(shell);
    expect(latest.activeContainerId).toBe(foregroundId);
    expect(latest.activeTabByContainer[foregroundId]).toBe(selectedTab);
    await expect(shell.getByLabel('地址栏')).toHaveValue(foreground.url());
    await shell.getByTitle('打开收藏夹').click();
    const scope = shell.locator('.bookmarkScope');
    await newWindowPage.evaluate(() => { document.title = 'Updated while bookmarks open'; });
    await scope.getByText('全局').click();
    await expect(scope.getByText('全局')).toHaveAttribute('aria-pressed', 'true');
    await scope.getByText('本容器').click();
    await expect(scope.getByText('本容器')).toHaveAttribute('aria-pressed', 'true');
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
  return waitForTabPage(browser, url);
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

function activeTab(snapshot: TestStateSnapshot) {
  if (!snapshot.activeContainerId) {
    return null;
  }
  const tabId = snapshot.activeTabByContainer[snapshot.activeContainerId];
  return snapshot.tabs.find((tab) => tab.id === tabId) ?? null;
}

async function activeTabUrl(shell: Page): Promise<string | null> {
  return activeTab(await getSnapshot(shell))?.url ?? null;
}

async function countShellPages(browser: Browser): Promise<number> {
  let count = 0;
  for (const context of browser.contexts()) {
    for (const page of context.pages()) {
      if (!page.url().startsWith('devtools://') && !page.url().startsWith('http')) {
        count += 1;
      }
    }
  }
  return count;
}
