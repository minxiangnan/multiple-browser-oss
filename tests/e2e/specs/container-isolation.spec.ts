import { chromium, expect, test } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import type { Browser, Page } from '@playwright/test';
import { startFixtureServer } from '../fixtures/server';
import { portableFixture } from '../helpers/portableUpgrade';
import { closeMainWindow, getCompiledAppExePath, getFreePort, killProcessTree, launchCompiledApp, waitForCdp } from '../helpers/launchApp';
import { createTestUserDataDir, removeTestUserDataDir } from '../helpers/userData';

test('keeps cookies and browser storage isolated between containers in the compiled Windows exe', async () => {
  const installedTarget = process.env.GITHUB_ACTIONS === 'true' && process.env.RUNNER_ENVIRONMENT === 'github-hosted'
    ? process.env.MB_UPGRADE_TARGET : undefined;
  const cdpPort = await getFreePort();
  const fixturePort = await getFreePort();
  const userDataDir = createTestUserDataDir('multi-browser-isolation');
  const portable = process.env.MB_PORTABLE_BASELINE ? await portableFixture(userDataDir, process.env.MB_PORTABLE_BASELINE) : undefined;
  const target = portable?.version ?? installedTarget;
  if (target) test.setTimeout(300_000);
  const exePath = portable?.exePath ?? getCompiledAppExePath();
  const fixtureServer = await startFixtureServer({ port: fixturePort });
  let appProcess = launchCompiledApp({
    exePath,
    extraEnv: portable ? { LOCALAPPDATA: userDataDir } : undefined,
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

    const initialState = await shell.evaluate(async () => window.multiBrowser.testGetStateSnapshot?.());
    const adminId = initialState?.activeContainerId;
    if (!adminId) {
      throw new Error('Expected an active default container');
    }

    await navigateActiveTab(shell, browser, `${fixtureServer.baseUrl}/login?user=admin_user`);
    await navigateActiveTab(shell, browser, `${fixtureServer.baseUrl}/storage?user=admin_storage`);

    const withClient = await shell.evaluate(async () =>
      window.multiBrowser.createContainer({ groupId: 'g_work', name: 'Client 1', color: '#f5222d' })
    );
    const clientId = withClient?.activeContainerId;
    if (!clientId || clientId === adminId) {
      throw new Error('Expected Client 1 to become the active container');
    }

    await navigateActiveTab(shell, browser, `${fixtureServer.baseUrl}/login?user=client_user`);
    await navigateActiveTab(shell, browser, `${fixtureServer.baseUrl}/storage?user=client_storage`);
    const clientPage = await navigateActiveTab(shell, browser, `${fixtureServer.baseUrl}/whoami?slot=client`);
    await expect.poll(() => readFixtureState(clientPage)).toMatchObject({
      cookieUser: 'client_user',
      localUser: 'client_user',
      sessionUser: 'client_user',
      storageUser: 'client_storage',
      cacheUser: 'client_storage',
      indexedStorageUser: 'client_storage'
    });

    expect(await readHttpCache(clientPage, 'default')).toBe('client_user');
    const clientPartition = await shell.evaluate(async (containerId) => window.multiBrowser.testGetPartitionSummary?.({ containerId }), clientId);
    expect(clientPartition).toMatchObject({
      containerId: clientId,
      partition: `persist:${clientId}`,
      storagePathAvailable: true
    });
    expect(clientPartition?.cookieNames).toEqual(expect.arrayContaining(['mb_user']));
    expect(JSON.stringify(clientPartition)).not.toContain('client_user');
    expect(JSON.stringify(clientPartition)).not.toContain('client_storage');

    await shell.evaluate(async (containerId) => window.multiBrowser.activateContainer(containerId), adminId);
    const adminPage = await navigateActiveTab(shell, browser, `${fixtureServer.baseUrl}/whoami?slot=admin`);
    await expect.poll(() => readFixtureState(adminPage)).toMatchObject({
      cookieUser: 'admin_user',
      localUser: 'admin_user',
      sessionUser: 'admin_user',
      storageUser: 'admin_storage',
      cacheUser: 'admin_storage',
      indexedStorageUser: 'admin_storage'
    });

    const adminPartition = await shell.evaluate(async (containerId) => window.multiBrowser.testGetPartitionSummary?.({ containerId }), adminId);
    expect(adminPartition).toMatchObject({
      containerId: adminId,
      partition: `persist:${adminId}`,
      storagePathAvailable: true
    });
    expect(adminPartition?.cookieNames).toEqual(expect.arrayContaining(['mb_user']));
    expect(JSON.stringify(adminPartition)).not.toContain('admin_user');
    expect(JSON.stringify(adminPartition)).not.toContain('admin_storage');
    expect(await readHttpCache(adminPage, 'default')).toBe('admin_user');

    if (target && !portable?.manual) {
      expect((await shell.evaluate(() => window.multiBrowser.updateStatus())).current).toBe(portable ? '1.0.1' : '1.0.0');
      await shell.getByTitle('更多', { exact: true }).click();
      await shell.getByRole('menuitem', { name: '检查更新' }).click();
      await expect(shell.getByRole('heading', { name: '发现新版本 ' + target })).toBeVisible({ timeout: 45000 });
      await shell.getByRole('dialog').getByRole('button', { name: '更新', exact: true }).click();
      const restart = shell.getByRole('dialog').getByRole('button', { name: '重启更新' });
      await expect(restart).toBeVisible({ timeout: 180000 });
      await portable?.verifyDownload();
      await restart.click();
      await expect.poll(() => appProcess.exitCode, { timeout: 30000 }).toBe(0);
      const findRestart = () => execFileSync('pwsh', ['-NoProfile', '-Command',
        'Get-Process -Name "Multi Browser" -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq [IO.Path]::GetFullPath($env:MB_COMPILED_APP_EXE_PATH) -and $_.MainWindowHandle -ne 0 } | Select-Object -First 1 -ExpandProperty Id' + '\nexit 0'
      ], { encoding: 'utf8', env: { ...process.env, MB_COMPILED_APP_EXE_PATH: exePath } }).trim();
      await expect.poll(findRestart, { timeout: 60000 }).toMatch(/^[0-9]+$/);
      execFileSync('taskkill', ['/PID', findRestart(), '/T', '/F']);
    } else {
      await closeMainWindow(shell);
    }
    if (process.platform === 'darwin') {
      await expect.poll(() => shell.isClosed()).toBe(true);
      await killProcessTree(appProcess);
    } else {
      await expect.poll(() => appProcess.exitCode).toBe(0);
    }
    await browser.close();
    if (portable?.manual) portable.overwrite();
    // Force recovery of the partition mapping before checking the original disk caches.
    if (!target) writeFileSync(join(userDataDir, 'containers.json'), '{broken');
    const restartPort = await getFreePort();
    appProcess = launchCompiledApp({ exePath, cdpPort: restartPort, userDataDir, fixtureBaseUrl: fixtureServer.baseUrl });
    await waitForCdp(restartPort, appProcess);
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${restartPort}`);
    let restored = await waitForRendererPage(browser);
    if (target) expect((await restored.evaluate(() => window.multiBrowser.updateStatus())).current).toBe(portable?.rollback ? '1.0.1' : target);
    await expect(restored.getByText('Multi Browser')).toBeVisible();
    await waitForTabPage(browser, `${fixtureServer.baseUrl}/whoami?slot=admin`);
    expect(browser.contexts().flatMap(ctx => ctx.pages()).some(page => page.url().includes('slot=client'))).toBe(false);
    // Exit with the client untouched for an entire run, then verify both disk caches.
    await closeMainWindow(restored);
    if (process.platform === 'darwin') await killProcessTree(appProcess);
    else await expect.poll(() => appProcess.exitCode).toBe(0);
    await browser.close();
    const nextPort = await getFreePort();
    appProcess = launchCompiledApp({ exePath, cdpPort: nextPort, userDataDir, fixtureBaseUrl: fixtureServer.baseUrl });
    await waitForCdp(nextPort, appProcess);
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${nextPort}`);
    restored = await waitForRendererPage(browser);
    await expect(restored.getByText('Multi Browser')).toBeVisible();
    for (const [id, user] of [[adminId, 'admin'], [clientId, 'client']]) {
      await restored.evaluate((id) => window.multiBrowser.activateContainer(id), id);
      const page = await waitForTabPage(browser, `${fixtureServer.baseUrl}/whoami?slot=${user}`);
      await expect.poll(() => readFixtureState(page)).toMatchObject({
        cookieUser: `${user}_user`, localUser: `${user}_user`, storageUser: `${user}_storage`,
        cacheUser: `${user}_storage`, indexedStorageUser: `${user}_storage`
      });
      expect(await readHttpCache(page, 'only-if-cached')).toBe(`${user}_user`);
    }
  } finally {
    portable?.close();
    await browser?.close().catch(() => undefined);
    await killProcessTree(appProcess);
    await fixtureServer.close();
    await removeTestUserDataDir(userDataDir);
  }
});

test('clears and deletes real container storage from the container action menu in the compiled Windows exe', async () => {
  const cdpPort = await getFreePort();
  const fixturePort = await getFreePort();
  const userDataDir = createTestUserDataDir('multi-browser-clear-delete');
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

    const dirtyWorkspace = await shell.evaluate(async () =>
      window.multiBrowser.createContainer({ groupId: 'g_work', name: 'Disposable', color: '#f5222d' })
    );
    const disposableId = dirtyWorkspace?.activeContainerId;
    if (!disposableId) {
      throw new Error('Expected Disposable to become active');
    }

    await navigateActiveTab(shell, browser, `${fixtureServer.baseUrl}/login?user=clear_user`);
    await navigateActiveTab(shell, browser, `${fixtureServer.baseUrl}/storage?user=clear_storage`);
    const beforeClear = await navigateActiveTab(shell, browser, `${fixtureServer.baseUrl}/whoami?phase=before-clear`);
    await expect.poll(() => readFixtureState(beforeClear)).toMatchObject({
      cookieUser: 'clear_user',
      localUser: 'clear_user',
      sessionUser: 'clear_user',
      storageUser: 'clear_storage',
      cacheUser: 'clear_storage',
      indexedStorageUser: 'clear_storage'
    });

    await openContainerMenu(shell, 'Disposable');
    await shell.getByRole('menuitem', { name: '清空容器数据' }).click();
    await expect(shell.getByRole('dialog', { name: '清空容器数据' })).toBeVisible();
    await shell.getByRole('button', { name: '取消' }).click();
    const afterClearCancel = await navigateActiveTab(shell, browser, `${fixtureServer.baseUrl}/whoami?phase=after-clear-cancel`);
    await expect.poll(() => readFixtureState(afterClearCancel)).toMatchObject({
      cookieUser: 'clear_user',
      localUser: 'clear_user',
      sessionUser: 'clear_user',
      storageUser: 'clear_storage',
      cacheUser: 'clear_storage',
      indexedStorageUser: 'clear_storage'
    });

    await openContainerMenu(shell, 'Disposable');
    await shell.getByRole('menuitem', { name: '清空容器数据' }).click();
    await expect(shell.getByRole('dialog', { name: '清空容器数据' })).toBeVisible();
    await shell.getByRole('button', { name: '确认清空' }).click();
    await expect(shell.locator('.operationToast')).toContainText('已清空容器数据：Disposable');
    await expect
      .poll(async () => shell.evaluate(async (containerId) => window.multiBrowser.testGetPartitionSummary?.({ containerId }), disposableId))
      .toMatchObject({ cookieNames: [] });

    const afterClear = await createActiveTabViaApi(shell, browser, `${fixtureServer.baseUrl}/whoami?phase=after-clear`);
    await expect.poll(() => readFixtureState(afterClear)).toMatchObject({
      cookieUser: '',
      localUser: '',
      sessionUser: '',
      storageUser: '',
      cacheUser: '',
      indexedStorageUser: ''
    });

    const deleteWorkspace = await shell.evaluate(async () =>
      window.multiBrowser.createContainer({ groupId: 'g_work', name: 'Delete Me', color: '#9c27ff' })
    );
    const deleteId = deleteWorkspace?.activeContainerId;
    if (!deleteId) {
      throw new Error('Expected Delete Me to become active');
    }

    await navigateActiveTab(shell, browser, `${fixtureServer.baseUrl}/login?user=delete_user`);
    await navigateActiveTab(shell, browser, `${fixtureServer.baseUrl}/storage?user=delete_storage`);
    await openContainerMenu(shell, 'Delete Me');
    await shell.getByRole('menuitem', { name: '删除容器' }).click();
    await expect(shell.getByRole('dialog', { name: '删除容器' })).toBeVisible();
    await shell.getByRole('button', { name: '取消' }).click();
    await expect(shell.locator('.containerRow').filter({ hasText: 'Delete Me' })).toBeVisible();
    const afterDeleteCancel = await navigateActiveTabViaApi(shell, browser, `${fixtureServer.baseUrl}/whoami?phase=after-delete-cancel`);
    await expect.poll(() => readFixtureState(afterDeleteCancel)).toMatchObject({
      cookieUser: 'delete_user',
      localUser: 'delete_user',
      sessionUser: 'delete_user',
      storageUser: 'delete_storage',
      cacheUser: 'delete_storage',
      indexedStorageUser: 'delete_storage'
    });

    await openContainerMenu(shell, 'Delete Me');
    await shell.getByRole('menuitem', { name: '删除容器' }).click();
    await expect(shell.getByRole('dialog', { name: '删除容器' })).toBeVisible();
    await shell.getByRole('button', { name: '确认删除' }).click();
    await expect(shell.locator('.operationToast')).toContainText('已删除容器：Delete Me');

    const afterDeleteState = await shell.evaluate(async () => window.multiBrowser.testGetStateSnapshot?.());
    expect(afterDeleteState?.containers.some((container) => container.id === deleteId)).toBe(false);
    expect(afterDeleteState?.tabs.some((tab) => tab.containerId === deleteId)).toBe(false);
    await expect
      .poll(async () => shell.evaluate(async (containerId) => window.multiBrowser.testGetPartitionSummary?.({ containerId }), deleteId))
      .toMatchObject({ cookieNames: [] });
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
  await expect.poll(() => activeTabUrl(shell), { timeout: 30_000 }).toBe(url);
  return waitForTabPage(browser, url);
}

async function navigateActiveTabViaApi(shell: Page, browser: Browser, url: string): Promise<Page> {
  await shell.evaluate(async (targetUrl) => window.multiBrowser.navigateActiveTab(targetUrl), url);
  await expect.poll(() => activeTabUrl(shell), { timeout: 30_000 }).toBe(url);
  return waitForTabPage(browser, url);
}

async function createActiveTabViaApi(shell: Page, browser: Browser, url: string): Promise<Page> {
  await shell.evaluate(async (targetUrl) => window.multiBrowser.createActiveTab(targetUrl), url);
  await expect.poll(() => activeTabUrl(shell), { timeout: 30_000 }).toBe(url);
  return waitForTabPage(browser, url);
}

async function activeTabUrl(shell: Page): Promise<string | null> {
  const state = await shell.evaluate(async () => window.multiBrowser.testGetStateSnapshot?.());
  if (!state?.activeContainerId) {
    return null;
  }
  const activeTabId = state.activeTabByContainer[state.activeContainerId];
  return state.tabs.find((tab) => tab.id === activeTabId)?.url ?? null;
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

async function openContainerMenu(shell: Page, containerName: string): Promise<void> {
  const row = shell.locator('.containerRow').filter({ hasText: containerName });
  await expect(row).toBeVisible();
  await row.getByTitle(`容器操作 ${containerName}`).click();
}

async function readHttpCache(page: Page, cache: RequestCache) {
  return page.evaluate(async (cache) => {
    const response = await fetch('/partition-cache', { mode: 'same-origin', cache });
    return response.text();
  }, cache);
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
