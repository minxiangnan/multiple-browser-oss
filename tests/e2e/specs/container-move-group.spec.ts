import { chromium, expect, test } from '@playwright/test';
import type { Browser, Page } from '@playwright/test';
import { startFixtureServer } from '../fixtures/server';
import { closeMainWindow, getCompiledAppExePath, getFreePort, killProcessTree, launchCompiledApp, waitForCdp } from '../helpers/launchApp';
import { createTestUserDataDir, removeTestUserDataDir } from '../helpers/userData';

test('moves a container between groups without changing its persisted browser session', async () => {
  const userDataDir = createTestUserDataDir('multi-browser-container-move-group');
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
    await waitForContentBounds(shell);

    const setup = await shell.evaluate(async () => {
      let workspace = await window.multiBrowser.createGroup('临时复现');
      const admin = workspace?.containers.find((container) => container.name === 'Admin');
      const targetGroup = workspace?.groups.find((group) => group.name === '临时复现');
      if (!workspace || !admin || !targetGroup) {
        throw new Error('Expected Admin and 临时复现 setup state');
      }
      return {
        adminId: admin.id,
        targetGroupId: targetGroup.id,
        partition: `persist:${admin.id}`
      };
    });

    await navigateActiveTab(shell, browser, `${fixtureServer.baseUrl}/login?user=admin_user`);
    await navigateActiveTab(shell, browser, `${fixtureServer.baseUrl}/storage?user=admin_storage`);

    const beforePartition = await shell.evaluate(
      async (containerId) => window.multiBrowser.testGetPartitionSummary?.({ containerId }),
      setup.adminId
    );
    expect(beforePartition).toMatchObject({
      containerId: setup.adminId,
      partition: setup.partition,
      storagePathAvailable: true
    });
    expect(beforePartition?.cookieNames).toEqual(expect.arrayContaining(['mb_user']));

    await openContainerMenu(shell, 'Admin');
    const moveMenuItem = shell.getByRole('menuitem', { name: '移动到分组 临时复现' });
    await expect(moveMenuItem).toBeVisible({ timeout: 3_000 });
    await moveMenuItem.click();
    await expect(shell.locator('.operationToast')).toContainText('已移动容器 Admin 到分组：临时复现');

    await expect(containerRowInGroup(shell, '临时复现', 'Admin')).toBeVisible();
    await expect(containerRowInGroup(shell, '工作账号', 'Admin')).toHaveCount(0);
    await expect
      .poll(async () => getAdminLocation(shell, setup.adminId))
      .toMatchObject({ groupId: setup.targetGroupId, partition: setup.partition, activeContainerId: setup.adminId });

    const afterMoveWhoami = await navigateActiveTab(shell, browser, `${fixtureServer.baseUrl}/whoami?phase=after-move`);
    await expect.poll(() => readFixtureState(afterMoveWhoami)).toMatchObject({
      cookieUser: 'admin_user',
      localUser: 'admin_user',
      sessionUser: 'admin_user',
      storageUser: 'admin_storage',
      cacheUser: 'admin_storage',
      indexedStorageUser: 'admin_storage'
    });

    await closeMainWindow(shell);
    await waitForProcessExit(appProcess);
    await browser.close().catch(() => undefined);
    browser = null;

    cdpPort = await getFreePort();
    appProcess = launchCompiledApp({ exePath, cdpPort, userDataDir, fixtureBaseUrl: fixtureServer.baseUrl });
    await waitForCdp(cdpPort, appProcess);
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`);
    const restartedShell = await waitForRendererPage(browser);
    await waitForContentBounds(restartedShell);
    await expect(containerRowInGroup(restartedShell, '临时复现', 'Admin')).toBeVisible();
    await expect
      .poll(async () => getAdminLocation(restartedShell, setup.adminId))
      .toMatchObject({ groupId: setup.targetGroupId, partition: setup.partition, activeContainerId: setup.adminId });

    const afterRestartWhoami = await navigateActiveTab(restartedShell, browser, `${fixtureServer.baseUrl}/whoami?phase=after-restart`);
    await expect.poll(() => readFixtureState(afterRestartWhoami)).toMatchObject({
      cookieUser: 'admin_user',
      localUser: 'admin_user',
      sessionUser: '',
      storageUser: 'admin_storage',
      cacheUser: 'admin_storage',
      indexedStorageUser: 'admin_storage'
    });
  } finally {
    await browser?.close().catch(() => undefined);
    await killProcessTree(appProcess);
    await fixtureServer.close();
    await removeTestUserDataDir(userDataDir);
  }
});

async function navigateActiveTab(shell: Page, browser: Browser, url: string): Promise<Page> {
  await shell.evaluate(async (targetUrl) => window.multiBrowser.navigateActiveTab(targetUrl), url);
  await expect.poll(() => getActiveTabUrl(shell), { timeout: 30_000 }).toBe(url);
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

async function waitForContentBounds(shell: Page): Promise<void> {
  await expect
    .poll(async () => {
      const snapshot = await shell.evaluate(async () => window.multiBrowser.testGetStateSnapshot?.());
      return (snapshot?.viewBounds?.width ?? 0) > 100 && (snapshot?.viewBounds?.height ?? 0) > 100;
    })
    .toBe(true);
}

async function openContainerMenu(shell: Page, containerName: string): Promise<void> {
  const row = shell.locator('.containerRow').filter({ hasText: containerName });
  await expect(row).toBeVisible();
  await row.getByTitle(`容器操作 ${containerName}`).click();
}

function containerRowInGroup(shell: Page, groupName: string, containerName: string) {
  return groupSection(shell, groupName).locator('.containerRow').filter({ hasText: containerName });
}

function groupSection(shell: Page, name: string) {
  return shell.locator('.containerGroup').filter({
    has: shell.locator('.groupHeader strong').filter({ hasText: new RegExp(`^${escapeRegex(name)}$`) })
  });
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function getAdminLocation(shell: Page, adminId: string): Promise<{
  groupId: string | undefined;
  partition: string | undefined;
  activeContainerId: string | null | undefined;
}> {
  return shell.evaluate(async (containerId) => {
    const state = await window.multiBrowser.testGetStateSnapshot?.();
    const container = state?.containers.find((item) => item.id === containerId);
    return {
      groupId: container?.groupId,
      partition: container ? `persist:${container.id}` : undefined,
      activeContainerId: state?.activeContainerId
    };
  }, adminId);
}

async function readFixtureState(page: Page): Promise<{
  cookieUser: string;
  localUser: string;
  sessionUser: string;
  storageUser: string;
  cacheUser: string;
  indexedStorageUser: string;
}> {
  return page.evaluate(async () => {
    const cacheResponse = await caches.match('/storage-cache-entry');
    const indexedStorageUser = await new Promise<string>((resolve) => {
      const request = indexedDB.open('mb-fixture-storage');
      request.onerror = () => resolve('');
      request.onupgradeneeded = () => resolve('');
      request.onsuccess = () => {
        const database = request.result;
        const tx = database.transaction('values', 'readonly');
        const getRequest = tx.objectStore('values').get('mb_storage_user');
        getRequest.onerror = () => {
          database.close();
          resolve('');
        };
        getRequest.onsuccess = () => {
          database.close();
          resolve(typeof getRequest.result === 'string' ? getRequest.result : '');
        };
      };
    });

    return {
      cookieUser: document.querySelector('#cookie-user')?.textContent ?? '',
      localUser: document.querySelector('#local-user')?.textContent ?? '',
      sessionUser: document.querySelector('#session-user')?.textContent ?? '',
      storageUser: localStorage.getItem('mb_storage_user') ?? '',
      cacheUser: cacheResponse ? await cacheResponse.text() : '',
      indexedStorageUser
    };
  });
}
