import { chromium, expect, test } from '@playwright/test';
import type { Browser, Page } from '@playwright/test';
import { startFixtureServer } from '../fixtures/server';
import { getCompiledAppExePath, getFreePort, killProcessTree, launchCompiledApp, waitForCdp } from '../helpers/launchApp';
import { createTestUserDataDir, removeTestUserDataDir } from '../helpers/userData';

test('opens full URLs directly and routes search terms to the fixture search engine in the compiled Windows exe', async () => {
  const userDataDir = createTestUserDataDir('multi-browser-address-search');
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

    const directUrl = `${fixtureServer.baseUrl}/title?name=Direct`;
    const directPage = await navigateAddress(shell, browser, directUrl);
    await expect(directPage.locator('[data-testid="fixture-title"]')).toHaveText('Direct');
    await expect(addressInput(shell)).toHaveValue(directUrl);

    const expectedSearchUrl = `${fixtureServer.baseUrl}/search?q=electron%20browser%20test`;
    const searchPage = await navigateAddress(shell, browser, 'electron browser test', expectedSearchUrl);
    await expect(searchPage.locator('[data-testid="fixture-search-query"]')).toHaveText('electron browser test');
    await expect(addressInput(shell)).toHaveValue(expectedSearchUrl);
    await expect.poll(async () => getActiveTabUrl(shell)).toBe(expectedSearchUrl);
  } finally {
    await browser?.close().catch(() => undefined);
    await killProcessTree(appProcess);
    await fixtureServer.close();
    await removeTestUserDataDir(userDataDir);
  }
});

async function navigateAddress(shell: Page, browser: Browser, input: string, expectedUrl = input): Promise<Page> {
  await addressInput(shell).fill(input);
  await addressInput(shell).press('Enter');
  return waitForTabPage(browser, expectedUrl);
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
  return shell.evaluate(async () => {
    const state = await window.multiBrowser.testGetStateSnapshot?.();
    if (!state?.activeContainerId) {
      return null;
    }
    const activeTabId = state.activeTabByContainer[state.activeContainerId];
    return state.tabs.find((tab) => tab.id === activeTabId)?.url ?? null;
  });
}
