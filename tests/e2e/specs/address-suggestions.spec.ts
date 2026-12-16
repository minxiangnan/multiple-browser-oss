import { chromium, expect, test } from '@playwright/test';
import type { Browser, Page } from '@playwright/test';
import { startFixtureServer } from '../fixtures/server';
import { getCompiledAppExePath, getFreePort, killProcessTree, launchCompiledApp, waitForCdp } from '../helpers/launchApp';
import { createTestUserDataDir, removeTestUserDataDir } from '../helpers/userData';

test('uses address suggestions only after arrow-key selection or mouse click', async () => {
  const userDataDir = createTestUserDataDir('multi-browser-address-suggestion-selection');
  const fixtureServer = await startFixtureServer();
  const exePath = getCompiledAppExePath();
  const cdpPort = await getFreePort();
  const appProcess = launchCompiledApp({ exePath, cdpPort, userDataDir, fixtureBaseUrl: fixtureServer.baseUrl });
  let browser: Browser | null = null;

  const alphaUrl = `${fixtureServer.baseUrl}/history-success?name=select-alpha`;
  const betaUrl = `${fixtureServer.baseUrl}/history-success?name=select-beta`;
  const searchUrl = `${fixtureServer.baseUrl}/search?q=History%20select-alpha`;
  const sharedQuery = 'history-success?name=select';

  try {
    await waitForCdp(cdpPort, appProcess);
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`);
    const shell = await waitForRendererPage(browser);
    await expect(shell.getByText('Multi Browser')).toBeVisible();

    await navigateActiveTab(shell, browser, alphaUrl);
    await expect.poll(() => getHistoryUrls(shell)).toContain(alphaUrl);
    await navigateActiveTab(shell, browser, betaUrl);
    await expect.poll(async () => getHistoryUrls(shell)).toEqual(expect.arrayContaining([alphaUrl, betaUrl]));

    await addressInput(shell).fill('History select-alpha');
    await expect(suggestionList(shell)).toBeVisible();
    await addressInput(shell).press('Enter');
    await waitForTabPage(browser, searchUrl);
    await expect(addressInput(shell)).toHaveValue(searchUrl);

    await addressInput(shell).fill(sharedQuery);
    await expect(suggestionList(shell)).toContainText(betaUrl);
    await addressInput(shell).press('Escape');
    await expect(suggestionList(shell)).toBeHidden();
    await expect(addressInput(shell)).toBeFocused();
    await expect(addressInput(shell)).toHaveValue(sharedQuery);
    await addressInput(shell).press('ArrowDown');
    await expect(suggestionList(shell)).toBeVisible();
    await addressInput(shell).press('Escape');
    await addressInput(shell).fill(sharedQuery + '-');
    await shell.screenshot({ path: 'tests/artifacts/e2e-051-address-suggestion-selection.png', fullPage: true });
    await addressInput(shell).press('ArrowDown');
    await expect(suggestionOption(shell, 'History select-beta', betaUrl)).toHaveAttribute('aria-selected', 'true');
    await addressInput(shell).press('Enter');
    await waitForTabPage(browser, betaUrl);
    await expect(addressInput(shell)).toHaveValue(betaUrl);

    await addressInput(shell).fill(sharedQuery);
    await expect(suggestionList(shell)).toContainText(alphaUrl);
    await addressInput(shell).press('ArrowUp');
    await expect(suggestionOption(shell, 'History select-alpha', alphaUrl)).toHaveAttribute('aria-selected', 'true');
    await addressInput(shell).press('Enter');
    await waitForTabPage(browser, alphaUrl);
    await expect(addressInput(shell)).toHaveValue(alphaUrl);

    await addressInput(shell).fill(sharedQuery);
    await suggestionOption(shell, 'History select-beta', betaUrl).click();
    await waitForTabPage(browser, betaUrl);
    await expect(addressInput(shell)).toHaveValue(betaUrl);
  } finally {
    await browser?.close().catch(() => undefined);
    await killProcessTree(appProcess);
    await fixtureServer.close();
    await removeTestUserDataDir(userDataDir);
  }
});

function addressInput(shell: Page) {
  return shell.getByRole('textbox', { name: '地址栏' });
}

function suggestionList(shell: Page) {
  return shell.getByRole('listbox', { name: '地址栏历史联想' });
}

function suggestionOption(shell: Page, title: string, url: string) {
  return suggestionList(shell).getByRole('option', { name: `打开历史记录 ${title} ${url}` });
}

async function navigateActiveTab(shell: Page, browser: Browser, url: string): Promise<Page> {
  await addressInput(shell).fill(url);
  await addressInput(shell).press('Enter');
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

async function getHistoryUrls(shell: Page): Promise<string[]> {
  return shell.evaluate(async () => (await window.multiBrowser.testGetStateSnapshot?.())?.urlHistory.map((entry) => entry.url) ?? []);
}
