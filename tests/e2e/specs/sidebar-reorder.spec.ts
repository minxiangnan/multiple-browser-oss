import { chromium, expect, test } from '@playwright/test';
import type { Browser, Page } from '@playwright/test';
import { startFixtureServer } from '../fixtures/server';
import { closeMainWindow, getCompiledAppExePath, getFreePort, killProcessTree, launchCompiledApp, waitForCdp } from '../helpers/launchApp';
import { createTestUserDataDir, removeTestUserDataDir } from '../helpers/userData';

test('persists group and container ordering without changing container sessions', async () => {
  const userDataDir = createTestUserDataDir('multi-browser-sidebar-reorder');
  const fixtureServer = await startFixtureServer();
  const exePath = getCompiledAppExePath();
  let cdpPort = await getFreePort();
  let appProcess = launchCompiledApp({ exePath, cdpPort, userDataDir, fixtureBaseUrl: fixtureServer.baseUrl });
  let browser: Browser | null = null;

  try {
    await waitForCdp(cdpPort, appProcess);
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`);
    const shell = await waitForRendererPage(browser);
    await expect(shell.getByText('Multi Browser')).toBeVisible();

    const setup = await shell.evaluate(async () => {
      await window.multiBrowser.createGroup('客户环境');
      await window.multiBrowser.createGroup('临时复现');
      await window.multiBrowser.createContainer({ groupId: 'g_work', name: 'Tester UI', color: '#ff6a00' });
      const workspace = await window.multiBrowser.createContainer({ groupId: 'g_work', name: 'Reviewer UI', color: '#9c27ff' });
      const admin = workspace?.containers.find((container) => container.name === 'Admin');
      const clientGroup = workspace?.groups.find((group) => group.name === '客户环境');
      const reproGroup = workspace?.groups.find((group) => group.name === '临时复现');
      if (!workspace || !admin || !clientGroup || !reproGroup) {
        throw new Error('Expected sidebar reorder setup state');
      }
      return {
        adminId: admin.id,
        clientGroupId: clientGroup.id,
        reproGroupId: reproGroup.id
      };
    });

    await shell.evaluate(async (containerId) => window.multiBrowser.activateContainer(containerId), setup.adminId);
    await navigateActiveTab(shell, browser, `${fixtureServer.baseUrl}/login?user=admin_reorder`);

    await renameGroup(shell, '客户环境', '客户环境 Renamed');
    await openGroupMenu(shell, '临时复现');
    await shell.getByRole('menuitem', { name: '上移分组' }).click();
    await openGroupMenu(shell, '临时复现');
    await shell.getByRole('menuitem', { name: '上移分组' }).click();

    await openContainerMenu(shell, 'Reviewer UI');
    await shell.getByRole('menuitem', { name: '上移容器' }).click();
    await openContainerMenu(shell, 'Reviewer UI');
    await shell.getByRole('menuitem', { name: '上移容器' }).click();

    await groupSection(shell, '客户环境 Renamed').getByTitle('折叠分组 客户环境 Renamed').click();
    await expect(groupSection(shell, '客户环境 Renamed').getByTitle('展开分组 客户环境 Renamed')).toBeVisible();

    await expect.poll(() => groupNames(shell)).toEqual(['临时复现', '工作账号', '客户环境 Renamed']);
    await expect.poll(() => containerNamesInGroup(shell, '工作账号')).toEqual(['Reviewer UI', 'Admin', 'Tester UI']);
    const rows = groupSection(shell, '工作账号').locator('.containerRow');
    await rows.first().dragTo(rows.last(), { targetPosition: { x: 50, y: 30 } });
    await expect.poll(() => containerNamesInGroup(shell, '工作账号')).toEqual(['Admin', 'Tester UI', 'Reviewer UI']);
    await rows.last().dragTo(rows.nth(1), { targetPosition: { x: 50, y: 6 } });
    await expect.poll(() => containerNamesInGroup(shell, '工作账号')).toEqual(['Admin', 'Reviewer UI', 'Tester UI']);
    await expect(shell.locator('.containerRow.isActive')).toContainText('Admin');
    await openGroupMenu(shell, '工作账号');
    await shell.screenshot({ path: 'tests/artifacts/e2e-009-sidebar-reorder-menu.png', fullPage: true });
    await openGroupMenu(shell, '工作账号');

    const whoamiBeforeRestart = await navigateActiveTab(shell, browser, `${fixtureServer.baseUrl}/whoami?slot=before-restart`);
    await expect.poll(() => readWhoami(whoamiBeforeRestart)).toMatchObject({
      cookieUser: 'admin_reorder',
      localUser: 'admin_reorder'
    });

    await shell.screenshot({ path: 'tests/artifacts/e2e-009-sidebar-reorder.png', fullPage: true });

    await closeMainWindow(shell);
    await waitForProcessExit(appProcess);
    await browser.close().catch(() => undefined);
    browser = null;

    cdpPort = await getFreePort();
    appProcess = launchCompiledApp({ exePath, cdpPort, userDataDir, fixtureBaseUrl: fixtureServer.baseUrl });
    await waitForCdp(cdpPort, appProcess);
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`);
    const restartedShell = await waitForRendererPage(browser);

    await expect.poll(() => groupNames(restartedShell)).toEqual(['临时复现', '工作账号', '客户环境 Renamed']);
    await expect.poll(() => containerNamesInGroup(restartedShell, '工作账号')).toEqual(['Admin', 'Reviewer UI', 'Tester UI']);
    await expect(groupSection(restartedShell, '客户环境 Renamed').getByTitle('展开分组 客户环境 Renamed')).toBeVisible();
    await restartedShell.evaluate(async (containerId) => window.multiBrowser.activateContainer(containerId), setup.adminId);
    const whoamiAfterRestart = await navigateActiveTab(restartedShell, browser, `${fixtureServer.baseUrl}/whoami?slot=after-restart`);
    await expect.poll(() => readWhoami(whoamiAfterRestart)).toMatchObject({
      cookieUser: 'admin_reorder',
      localUser: 'admin_reorder'
    });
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

async function navigateActiveTab(shell: Page, browser: Browser, url: string): Promise<Page> {
  await shell.evaluate(async (targetUrl) => window.multiBrowser.navigateActiveTab(targetUrl), url);
  return waitForTabPage(browser, url);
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
  const state = await (await waitForRendererPage(browser)).evaluate(() => window.multiBrowser.stateGet());
  const targets = browser.contexts().flatMap((context) => context.pages().map((page) => page.url()));
  throw new Error(`Timed out waiting for tab page: ${expectedUrl}; targets: ${targets.join(', ')}; active: ${state.activeContainerId}; tabs: ${state.tabs.map((tab) => tab.url).join(', ')}`);
}

async function waitForProcessExit(appProcess: ReturnType<typeof launchCompiledApp>): Promise<void> {
  if (appProcess.exitCode !== null) {
    return;
  }
  await new Promise<void>((resolveExit) => {
    const timeout = setTimeout(resolveExit, 5_000);
    appProcess.once('exit', () => {
      clearTimeout(timeout);
      resolveExit();
    });
  });
  if (appProcess.exitCode === null) {
    await killProcessTree(appProcess);
  }
}

async function renameGroup(shell: Page, currentName: string, nextName: string): Promise<void> {
  const group = groupSection(shell, currentName);
  await expect(group).toBeVisible();
  await group.getByTitle(`重命名分组 ${currentName}`).click();
  await shell.getByLabel('分组名称').fill(nextName);
  await shell.getByLabel('分组名称').press('Enter');
  await expect(groupSection(shell, nextName)).toBeVisible();
}

async function openGroupMenu(shell: Page, groupName: string): Promise<void> {
  const group = groupSection(shell, groupName);
  await expect(group).toBeVisible();
  const trigger = group.getByTitle(`分组操作 ${groupName}`);
  await expect(trigger).toBeVisible({ timeout: 3_000 });
  await trigger.click();
}

async function openContainerMenu(shell: Page, containerName: string): Promise<void> {
  const row = shell.locator('.containerRow').filter({
    has: shell.locator('span').filter({ hasText: new RegExp(`^${escapeRegex(containerName)}$`) })
  });
  await expect(row).toBeVisible();
  await row.getByTitle(`容器操作 ${containerName}`).click();
}

function groupSection(shell: Page, name: string) {
  return shell.locator('.containerGroup').filter({
    has: shell.locator('.groupHeader strong').filter({ hasText: new RegExp(`^${escapeRegex(name)}$`) })
  });
}

async function groupNames(shell: Page): Promise<string[]> {
  return shell.locator('.containerGroup .groupHeader strong').evaluateAll((nodes) =>
    nodes.map((node) => node.textContent?.trim() ?? '').filter(Boolean)
  );
}

async function containerNamesInGroup(shell: Page, groupName: string): Promise<string[]> {
  return groupSection(shell, groupName).locator('.containerRow').evaluateAll((rows) =>
    rows
      .map((row) => {
        const nameSpan = Array.from(row.querySelectorAll('span')).find((span) => !span.classList.contains('colorStrip'));
        return nameSpan?.textContent?.trim() ?? '';
      })
      .filter(Boolean)
  );
}

async function readWhoami(page: Page): Promise<{ cookieUser: string; localUser: string }> {
  return page.evaluate(() => ({
    cookieUser: document.querySelector('#cookie-user')?.textContent ?? '',
    localUser: document.querySelector('#local-user')?.textContent ?? ''
  }));
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
