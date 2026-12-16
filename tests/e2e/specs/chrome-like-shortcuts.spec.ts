import { chromium, expect, test } from '@playwright/test';
import type { Browser, Page } from '@playwright/test';
import type { TestStateSnapshot } from '../../../src/main/ipc/testIpc';
import { startFixtureServer } from '../fixtures/server';
import { getCompiledAppExePath, getFreePort, killProcessTree, launchCompiledApp, waitForCdp } from '../helpers/launchApp';
import { createTestUserDataDir, removeTestUserDataDir } from '../helpers/userData';

test('keeps common Chrome-like shortcuts and toolbar entry points available', async () => {
  const userDataDir = createTestUserDataDir('multi-browser-chrome-like-shortcuts');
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

    const firstUrl = `${fixtureServer.baseUrl}/title?name=Chrome%20Like%20First`;
    const secondUrl = `${fixtureServer.baseUrl}/title?name=Chrome%20Like%20Second`;
    await navigateAddress(shell, browser, firstUrl);
    const content = await navigateAddress(shell, browser, secondUrl);
    await content.locator('body').click();
    await content.keyboard.press('ControlOrMeta+L');
    await expect(addressInput(shell)).toBeFocused();

    const tabCountBeforeNew = await topTabCount(shell);
    await shell.keyboard.press('ControlOrMeta+T');
    await expect(shell.locator('.topTab')).toHaveCount(tabCountBeforeNew + 1);
    await expect.poll(() => activeTabUrl(shell)).toBe('https://www.baidu.com');

    await shell.keyboard.press('ControlOrMeta+W');
    await expect(shell.locator('.topTab')).toHaveCount(tabCountBeforeNew);
    await expect.poll(() => activeTabUrl(shell)).toBe(secondUrl);

    await shell.keyboard.press('ControlOrMeta+R');
    await expect.poll(() => activeTabUrl(shell)).toBe(secondUrl);
    await expect.poll(() => activeTabLoading(shell)).toBe(false);

    await shell.keyboard.press('Alt+ArrowLeft');
    await expect.poll(() => activeTabUrl(shell)).toBe(firstUrl);
    await shell.keyboard.press('Alt+ArrowRight');
    await expect.poll(() => activeTabUrl(shell)).toBe(secondUrl);

    await shell.keyboard.press('ControlOrMeta+L');
    await addressInput(shell).fill('chrome like search');
    await addressInput(shell).press('Enter');
    await expect.poll(async () => {
      const url = await activeTabUrl(shell);
      return url ? new URL(url).searchParams.get('q') : null;
    }).toBe('chrome like search');

    await shell.keyboard.press('ControlOrMeta+D');
    const bookmarkPanel = shell.getByRole('dialog', { name: '收藏夹' });
    await expect(bookmarkPanel).toBeVisible();
    await expect(bookmarkPanel).toContainText('chrome like search');
    await shell.getByTitle('打开收藏夹').click();
    await expect(bookmarkPanel).toHaveCount(0);

    await shell.keyboard.press(process.platform === 'darwin' ? 'Meta+Alt+I' : 'Control+Shift+I');
    await expect.poll(() => activeDevToolsOpen(shell)).toBe(true);
    await expect(shell.getByRole('button', { name: 'F12' })).toHaveCount(0);
    await expect(shell.locator('.f12Button')).toHaveCount(0);

    await shell.getByTitle('下载').click();
    await expect(shell.getByRole('dialog', { name: '下载内容' })).toBeVisible();
    await shell.getByTitle('下载').click();
    await expect(shell.getByRole('dialog', { name: '下载内容' })).toHaveCount(0);

    await shell.getByTitle('扩展程序').click();
    await shell.getByRole('menu', { name: '扩展程序菜单' }).getByRole('menuitem', { name: '管理扩展程序' }).click();
    await expect(shell.getByRole('region', { name: '扩展程序' })).toBeVisible();
    await expect(addressInput(shell)).toHaveValue('mb://extensions');
    await shell.screenshot({ path: 'tests/artifacts/e2e-039-chrome-like-shortcuts.png', fullPage: true });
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

async function getSnapshot(shell: Page): Promise<TestStateSnapshot> {
  const state = await shell.evaluate(async () => window.multiBrowser.testGetStateSnapshot?.());
  if (!state) {
    throw new Error('Expected E2E state snapshot');
  }
  return state;
}

async function topTabCount(shell: Page): Promise<number> {
  return shell.locator('.topTab').count();
}

function activeTab(snapshot: TestStateSnapshot) {
  if (!snapshot.activeContainerId) {
    return null;
  }
  const activeTabId = snapshot.activeTabByContainer[snapshot.activeContainerId];
  return snapshot.tabs.find((tab) => tab.id === activeTabId) ?? null;
}

async function activeTabUrl(shell: Page): Promise<string | null> {
  return activeTab(await getSnapshot(shell))?.url ?? null;
}

async function activeTabLoading(shell: Page): Promise<boolean | null> {
  return activeTab(await getSnapshot(shell))?.isLoading ?? null;
}

async function activeDevToolsOpen(shell: Page): Promise<boolean | null> {
  const state = await getSnapshot(shell);
  const activeContainer = state.containers.find((container) => container.id === state.activeContainerId);
  return activeContainer?.devTools.open ?? null;
}
