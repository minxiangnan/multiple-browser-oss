import { chromium, expect, test } from '@playwright/test';
import type { Browser, Page } from '@playwright/test';
import { startFixtureServer } from '../fixtures/server';
import { getCompiledAppExePath, getFreePort, killProcessTree, launchCompiledApp, waitForCdp } from '../helpers/launchApp';
import { createTestUserDataDir, removeTestUserDataDir } from '../helpers/userData';

test('supports back, forward, reload, and stop from the compiled Windows exe navigation bar', async () => {
  const userDataDir = createTestUserDataDir('multi-browser-navigation-controls');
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

    const whoamiUrl = `${fixtureServer.baseUrl}/whoami?nav=back`;
    const storageUrl = `${fixtureServer.baseUrl}/storage?user=navigation_storage`;
    const whoamiPage = await navigateAddress(shell, browser, whoamiUrl);
    await expect(whoamiPage.locator('h1')).toHaveText('Fixture Whoami');
    const storagePage = await navigateAddress(shell, browser, storageUrl);
    await expect(storagePage.locator('h1')).toHaveText('Fixture Storage');
    await expect(shell.getByTitle('前进')).toBeDisabled();
    await expect(shell.getByTitle('后退')).toBeEnabled();

    await shell.getByTitle('后退').click();
    await expect.poll(async () => getActiveTabUrl(shell)).toBe(whoamiUrl);
    await expect(addressInput(shell)).toHaveValue(whoamiUrl);

    await shell.getByTitle('前进').click();
    await expect.poll(async () => getActiveTabUrl(shell)).toBe(storageUrl);
    await expect(addressInput(shell)).toHaveValue(storageUrl);
    await shell.getByRole('button', { name: '刷新', exact: true }).click();
    await expect.poll(async () => getActiveTabLoading(shell)).toBe(false);
    await expect(addressInput(shell)).toHaveValue(storageUrl);
    await expect(storagePage.locator('h1')).toHaveText('Fixture Storage');

    const slowUrl = `${fixtureServer.baseUrl}/slow?ms=5000`;
    await addressInput(shell).fill(slowUrl);
    await addressInput(shell).press('Enter');
    await expect.poll(async () => getActiveTabUrl(shell)).toBe(slowUrl);
    await expect.poll(async () => getActiveTabLoading(shell)).toBe(true);
    const stopButton = shell.getByRole('button', { name: '停止加载' });
    await expect(stopButton).toBeVisible({ timeout: 3_000 });
    await stopButton.click();
    await expect.poll(async () => getActiveTabLoading(shell)).toBe(false);
    await expect.poll(async () => getActiveTabUrl(shell)).toBe(storageUrl);
    await expect(addressInput(shell)).toHaveValue(storageUrl);

    const offlinePort = await getFreePort();
    const retryUrl = `http://127.0.0.1:${offlinePort}/whoami`;
    await addressInput(shell).fill(retryUrl);
    await addressInput(shell).press('Enter');
    const failure = shell.getByRole('status').filter({ hasText: '页面加载失败' });
    await expect(failure).toBeVisible();
    const recovered = await startFixtureServer({ port: offlinePort });
    try {
      await failure.getByRole('button', { name: '重试' }).click();
      const page = await waitForTabPage(browser, retryUrl);
      await expect(page.locator('h1')).toHaveText('Fixture Whoami');
      await expect(failure).toBeHidden();
    } finally {
      await recovered.close();
    }
  } finally {
    await browser?.close().catch(() => undefined);
    await killProcessTree(appProcess);
    await fixtureServer.close();
    await removeTestUserDataDir(userDataDir);
  }
});

async function navigateAddress(shell: Page, browser: Browser, input: string): Promise<Page> {
  await addressInput(shell).fill(input);
  await addressInput(shell).press('Enter');
  return waitForTabPage(browser, input);
}

function addressInput(shell: Page) {
  return shell.getByRole('textbox', { name: '地址栏' });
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

async function getActiveTabUrl(shell: Page): Promise<string | null> {
  const tab = await getActiveTab(shell);
  return tab?.url ?? null;
}

async function getActiveTabLoading(shell: Page): Promise<boolean | null> {
  const tab = await getActiveTab(shell);
  return tab?.isLoading ?? null;
}

async function getActiveTab(shell: Page): Promise<{ url: string; isLoading: boolean } | null> {
  return shell.evaluate(async () => {
    const state = await window.multiBrowser.testGetStateSnapshot?.();
    if (!state?.activeContainerId) {
      return null;
    }
    const activeTabId = state.activeTabByContainer[state.activeContainerId];
    const tab = state.tabs.find((item) => item.id === activeTabId);
    return tab ? { url: tab.url, isLoading: tab.isLoading } : null;
  });
}
