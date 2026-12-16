import { chromium, expect, test } from '@playwright/test';
import type { Browser, Page } from '@playwright/test';
import { startFixtureServer } from '../fixtures/server';
import { getCompiledAppExePath, getFreePort, killProcessTree, launchCompiledApp, waitForCdp } from '../helpers/launchApp';
import { createTestUserDataDir, removeTestUserDataDir } from '../helpers/userData';

test('shows only the active container tabs and restores the last active tab per container', async () => {
  const userDataDir = createTestUserDataDir('multi-browser-tab-isolation');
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

    const setup = await shell.evaluate(async (baseUrl) => {
      const adminOrdersUrl = `${baseUrl}/title?name=Admin%20Orders`;
      const adminReportsUrl = `${baseUrl}/title?name=Admin%20Reports`;
      const testerConsoleUrl = `${baseUrl}/title?name=Tester%20Console`;
      let workspace = await window.multiBrowser.createActiveTab(adminOrdersUrl);
      workspace = await window.multiBrowser.createActiveTab(adminReportsUrl);
      workspace = await window.multiBrowser.createContainer({ groupId: 'g_work', name: 'Tester A', color: '#ff6a00' });
      const tester = workspace?.containers.find((container) => container.name === 'Tester A');
      if (!workspace || !tester) {
        throw new Error('Expected Tester A container to be created');
      }
      workspace = await window.multiBrowser.navigateActiveTab(testerConsoleUrl);
      const admin = workspace?.containers.find((container) => container.name === 'Admin');
      const adminOrders = workspace?.tabs.find((tab) => tab.url === adminOrdersUrl);
      const adminReports = workspace?.tabs.find((tab) => tab.url === adminReportsUrl);
      const testerConsole = workspace?.tabs.find((tab) => tab.url === testerConsoleUrl);
      if (!workspace || !admin || !adminOrders || !adminReports || !testerConsole) {
        throw new Error('Expected tab isolation setup state');
      }
      await window.multiBrowser.activateTab(adminOrders.id);
      return {
        adminId: admin.id,
        adminOrdersId: adminOrders.id,
        adminReportsId: adminReports.id,
        testerId: tester.id,
        testerConsoleId: testerConsole.id
      };
    }, fixtureServer.baseUrl);

    await shell.evaluate(async (containerId) => window.multiBrowser.activateContainer(containerId), setup.adminId);
    await expect.poll(() => topTabLabels(shell)).toEqual([expect.stringMatching(/^百度/), 'Admin Orders Workspace', 'Admin Reports Workspace']);
    await expect.poll(() => activeTopTabLabel(shell)).toBe('Admin Orders Workspace');
    await expect.poll(() => activeTabIdForContainer(shell, setup.adminId)).toBe(setup.adminOrdersId);
    await expect(shell.locator('.topTab')).toHaveCount(3);
    await expect(shell.locator('.topTab').filter({ hasText: 'Tester Console' })).toHaveCount(0);
    await shell.screenshot({ path: 'tests/artifacts/e2e-010-tab-isolation-admin.png', fullPage: true });

    await shell.evaluate(async (containerId) => window.multiBrowser.activateContainer(containerId), setup.testerId);
    await expect.poll(() => topTabLabels(shell)).toEqual(['Tester Console Workspace']);
    await expect.poll(() => activeTopTabLabel(shell)).toBe('Tester Console Workspace');
    await expect.poll(() => activeTabIdForContainer(shell, setup.testerId)).toBe(setup.testerConsoleId);
    await expect(shell.locator('.topTab')).toHaveCount(1);
    await expect(shell.locator('.topTab').filter({ hasText: 'Admin Orders' })).toHaveCount(0);
    await expect(shell.locator('.topTab').filter({ hasText: 'Admin Reports' })).toHaveCount(0);
    await shell.screenshot({ path: 'tests/artifacts/e2e-010-tab-isolation-tester.png', fullPage: true });

    await shell.evaluate(async (containerId) => window.multiBrowser.activateContainer(containerId), setup.adminId);
    await expect.poll(() => topTabLabels(shell)).toEqual([expect.stringMatching(/^百度/), 'Admin Orders Workspace', 'Admin Reports Workspace']);
    await expect.poll(() => activeTopTabLabel(shell)).toBe('Admin Orders Workspace');
    await expect.poll(() => activeTabIdForContainer(shell, setup.adminId)).toBe(setup.adminOrdersId);
    await expect.poll(() => activeTabIdForContainer(shell, setup.testerId)).toBe(setup.testerConsoleId);
  } finally {
    await browser?.close().catch(() => undefined);
    await killProcessTree(appProcess);
    await fixtureServer.close();
    await removeTestUserDataDir(userDataDir);
  }
});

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

async function topTabLabels(shell: Page): Promise<string[]> {
  return shell.locator('.topTab').evaluateAll((tabs) =>
    tabs.map((tab) => {
      const labels = Array.from(tab.querySelectorAll('span'))
        .map((span) => span.textContent?.trim() ?? '')
        .filter(Boolean);
      return labels[1] ?? labels[0] ?? '';
    })
  );
}

async function activeTopTabLabel(shell: Page): Promise<string | null> {
  const activeLabels = await shell.locator('.topTab.isActive').evaluateAll((tabs) =>
    tabs.map((tab) => {
      const labels = Array.from(tab.querySelectorAll('span'))
        .map((span) => span.textContent?.trim() ?? '')
        .filter(Boolean);
      return labels[1] ?? labels[0] ?? '';
    })
  );
  return activeLabels[0] ?? null;
}

async function activeTabIdForContainer(shell: Page, containerId: string): Promise<string | null> {
  return shell.evaluate(async (id) => {
    const state = await window.multiBrowser.testGetStateSnapshot?.();
    return state?.activeTabByContainer[id] ?? null;
  }, containerId);
}
