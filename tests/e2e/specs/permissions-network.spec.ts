import { chromium, expect, test } from '@playwright/test';
import type { Browser, Page } from '@playwright/test';
import { startFixtureServer } from '../fixtures/server';
import { getCompiledAppExePath, getFreePort, killProcessTree, launchCompiledApp, waitForCdp } from '../helpers/launchApp';
import { createTestUserDataDir, removeTestUserDataDir } from '../helpers/userData';

test('allows site permissions by default and keeps the main network policy on system TUN', async () => {
  const userDataDir = createTestUserDataDir('multi-browser-permissions-network');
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

    await expect(shell.getByText('网络：跟随系统/TUN')).toBeVisible();
    await expect(shell.getByText(/HTTP 代理|SOCKS5|代理连通性测试|网络：直连/)).toHaveCount(0);

    const permissionUrl = `${fixtureServer.baseUrl}/permission`;
    const permissionPage = await navigateActiveTab(shell, browser, permissionUrl);
    await permissionPage.getByRole('button', { name: 'Request permissions' }).click();

    await expect(permissionPage.locator('#notification-result')).toHaveText('granted');
    await expect(permissionPage.locator('#geolocation-result')).not.toHaveText('denied', { timeout: 5_000 });

    const origin = fixtureServer.baseUrl;
    await expect
      .poll(async () => getActiveContainerPermissions(shell, origin))
      .toMatchObject({
        notifications: 'allow',
        geolocation: 'allow'
      });

    await shell.getByTitle('容器操作 Admin').click();
    await shell.getByRole('menuitem', { name: '权限记录' }).click();
    const permissionDialog = shell.getByRole('dialog', { name: '权限记录' });
    await expect(permissionDialog).toBeVisible();
    await expect(permissionDialog).toContainText(origin);
    await expect(permissionDialog).toContainText('notifications: allow');
    await expect(permissionDialog).toContainText('geolocation: allow');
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

async function getActiveContainerPermissions(shell: Page, origin: string): Promise<Record<string, 'allow'>> {
  return shell.evaluate(async (targetOrigin) => {
    const state = await window.multiBrowser.stateGet();
    const activeContainer = state.containers.find((container) => container.id === state.activeContainerId);
    return activeContainer?.permissions.sitePermissions[targetOrigin] ?? {};
  }, origin);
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
