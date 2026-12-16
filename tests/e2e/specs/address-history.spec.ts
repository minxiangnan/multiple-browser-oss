import { chromium, expect, test } from '@playwright/test';
import type { Browser, Page } from '@playwright/test';
import { startFixtureServer } from '../fixtures/server';
import { getCompiledAppExePath, getFreePort, killProcessTree, launchCompiledApp, waitForCdp } from '../helpers/launchApp';
import { createTestUserDataDir, removeTestUserDataDir } from '../helpers/userData';

test('remembers only successful address history and opens suggestions with the current container session', async () => {
  const fixturePort = await getFreePort();
  const userDataDir = createTestUserDataDir('multi-browser-address-history');
  const fixtureServer = await startFixtureServer({ port: fixturePort });
  const exePath = getCompiledAppExePath();
  const successUrl = `${fixtureServer.baseUrl}/history-success?name=admin`;
  const failUrl = `${fixtureServer.baseUrl}/history-fail?code=503`;
  let cdpPort = await getFreePort();
  let appProcess = launchCompiledApp({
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

    await navigateActiveTab(shell, browser, `${fixtureServer.baseUrl}/login?user=admin_history`);
    const successPage = await navigateActiveTab(shell, browser, successUrl);
    await expect(successPage.locator('h1')).toHaveText('History admin');
    await expect
      .poll(async () => (await getUrlHistory(shell)).some((entry) => entry.url === successUrl && entry.title === 'History admin'))
      .toBe(true);

    const failPage = await navigateActiveTab(shell, browser, failUrl);
    await expect(failPage.locator('body')).toContainText('history failed with 503');
    await expect.poll(async () => (await getActiveTabUrl(shell))).toBe(failUrl);
    await shell.waitForTimeout(500);
    expect((await getUrlHistory(shell)).some((entry) => entry.url === failUrl)).toBe(false);
    await addressInput(shell).fill('draft unsubmitted search');
    await shell.waitForTimeout(300);
    expect(
      (await getUrlHistory(shell)).some(
        (entry) => entry.url.includes('draft%20unsubmitted%20search') || entry.title.includes('draft unsubmitted search')
      )
    ).toBe(false);

    const testerWorkspace = await shell.evaluate(async () =>
      window.multiBrowser.createContainer({ groupId: 'g_work', name: 'Tester History', color: '#ff6a00' })
    );
    const testerId = testerWorkspace?.activeContainerId;
    if (!testerId) {
      throw new Error('Expected Tester History to become the active container');
    }

    await navigateActiveTab(shell, browser, `${fixtureServer.baseUrl}/login?user=tester_history`);
    await addressInput(shell).fill('History admin');
    const titleSuggestions = shell.getByRole('listbox', { name: '地址栏历史联想' });
    await expect(titleSuggestions).toBeVisible();
    await expect(titleSuggestions).toContainText(successUrl);
    await addressInput(shell).press('Enter');
    const titleSearchUrl = `${fixtureServer.baseUrl}/search?q=History%20admin`;
    await waitForTabPage(browser, titleSearchUrl);
    await expect(addressInput(shell)).toHaveValue(titleSearchUrl);

    await addressInput(shell).fill('history-success');
    const suggestions = shell.getByRole('listbox', { name: '地址栏历史联想' });
    await expect(suggestions).toBeVisible();
    await expect(suggestions).toContainText(successUrl);
    await expect(suggestions).not.toContainText(failUrl);
    await addressInput(shell).press('ArrowDown');
    await addressInput(shell).press('Enter');
    await waitForTabPage(browser, successUrl);
    await expect(addressInput(shell)).toHaveValue(successUrl);

    const testerWhoami = await navigateActiveTab(shell, browser, `${fixtureServer.baseUrl}/whoami?slot=tester-after-history`);
    await expect.poll(() => readWhoamiState(testerWhoami)).toMatchObject({
      cookieUser: 'tester_history',
      localUser: 'tester_history',
      sessionUser: 'tester_history'
    });

    const historyEntry = (await getUrlHistory(shell)).find((entry) => entry.url === successUrl);
    expect(historyEntry).toBeTruthy();
    expect(Object.keys(historyEntry ?? {}).sort()).toEqual(['id', 'lastVisitedAt', 'title', 'url', 'visitCount']);

    await browser.close();
    browser = null;
    await killProcessTree(appProcess);

    cdpPort = await getFreePort();
    appProcess = launchCompiledApp({
      exePath,
      cdpPort,
      userDataDir,
      fixtureBaseUrl: fixtureServer.baseUrl
    });
    await waitForCdp(cdpPort, appProcess);
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`);
    const restartedShell = await waitForRendererPage(browser);
    await expect(restartedShell.getByText('Multi Browser')).toBeVisible();

    await addressInput(restartedShell).fill('history-success');
    const restartedSuggestions = restartedShell.getByRole('listbox', { name: '地址栏历史联想' });
    await expect(restartedSuggestions).toBeVisible();
    await expect(restartedSuggestions).toContainText(successUrl);
    await expect(restartedSuggestions).not.toContainText(failUrl);
    await restartedSuggestions.getByRole('option', { name: /打开历史记录 History admin/ }).click();
    await waitForTabPage(browser, successUrl);
    await expect(addressInput(restartedShell)).toHaveValue(successUrl);
  } finally {
    await browser?.close().catch(() => undefined);
    await killProcessTree(appProcess);
    await fixtureServer.close();
    await removeTestUserDataDir(userDataDir);
  }
});

async function navigateActiveTab(shell: Page, browser: Browser, url: string): Promise<Page> {
  await addressInput(shell).fill(url);
  await addressInput(shell).press('Enter');
  return waitForTabPage(browser, url);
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

async function getUrlHistory(shell: Page): Promise<Array<{ id: string; url: string; title: string; visitCount: number; lastVisitedAt: number }>> {
  return shell.evaluate(async () => (await window.multiBrowser.testGetStateSnapshot?.())?.urlHistory ?? []);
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

async function readWhoamiState(page: Page): Promise<{ cookieUser: string; localUser: string; sessionUser: string }> {
  return page.evaluate(() => ({
    cookieUser: document.querySelector('#cookie-user')?.textContent ?? '',
    localUser: document.querySelector('#local-user')?.textContent ?? '',
    sessionUser: document.querySelector('#session-user')?.textContent ?? ''
  }));
}
