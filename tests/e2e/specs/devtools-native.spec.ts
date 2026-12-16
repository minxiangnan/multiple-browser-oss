import { chromium, expect, test } from '@playwright/test';
import type { Browser, Page } from '@playwright/test';
import { startFixtureServer } from '../fixtures/server';
import { getCompiledAppExePath, getFreePort, killProcessTree, launchCompiledApp, waitForCdp } from '../helpers/launchApp';
import { createTestUserDataDir, removeTestUserDataDir } from '../helpers/userData';

test('opens native Chromium DevTools and keeps console network and storage scoped to the active container', async () => {
  const userDataDir = createTestUserDataDir('multi-browser-native-devtools');
  const fixtureServer = await startFixtureServer();
  const exePath = getCompiledAppExePath();
  const cdpPort = await getFreePort();
  const appProcess = launchCompiledApp({ exePath, cdpPort, userDataDir, fixtureBaseUrl: fixtureServer.baseUrl });
  let browser: Browser | null = null;

  try {
    await waitForCdp(cdpPort, appProcess);
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`);
    const shell = await waitForRendererPage(browser);
    await expect(shell.getByText('Multi Browser')).toBeVisible();

    const consolePage = await navigateAddress(shell, browser, `${fixtureServer.baseUrl}/console`);
    await expect(shell.getByRole('button', { name: 'F12' })).toHaveCount(0);
    await expect(shell.locator('.f12Button')).toHaveCount(0);
    const activeConsoleTabId = await activeTabId(shell);
    if (!activeConsoleTabId) {
      throw new Error('Expected active console tab');
    }

    await shell.keyboard.press('F12');
    await waitForDevToolsTarget(cdpPort);
    await expect.poll(() => activeTabDevToolsOpen(shell)).toBe(true);
    await shell.keyboard.press('F12');
    await expect.poll(() => activeTabDevToolsOpen(shell)).toBe(false);
    await shell.keyboard.press(process.platform === 'darwin' ? 'Meta+Alt+I' : 'Control+Shift+I');
    await waitForDevToolsTarget(cdpPort);
    await expect.poll(() => activeTabDevToolsOpen(shell)).toBe(true);

    await shell.evaluate(async () => window.multiBrowser.createActiveTab('https://www.google.com'));
    const secondTabId = await activeTabId(shell);
    if (!secondTabId || secondTabId === activeConsoleTabId) {
      throw new Error('Expected a second active tab');
    }
    await expect.poll(() => tabDevTools(shell, secondTabId)).toMatchObject({ open: false, dock: 'bottom' });
    await expect(shell.getByTitle('右侧 DevTools')).toHaveAttribute('aria-pressed', 'false');
    await shell.getByTitle('底部 DevTools').click();
    await waitForDevToolsTarget(cdpPort);
    await expect.poll(() => tabDevTools(shell, secondTabId)).toMatchObject({ open: true, dock: 'bottom' });
    await expect.poll(() => tabDevTools(shell, activeConsoleTabId)).toMatchObject({ open: true, dock: 'right' });
    await shell.keyboard.press('F12');
    await expect.poll(() => tabDevTools(shell, secondTabId)).toMatchObject({ open: false, dock: 'bottom' });
    await expect.poll(() => tabDevTools(shell, activeConsoleTabId)).toMatchObject({ open: true, dock: 'right' });
    await shell.keyboard.press('F12');
    await waitForDevToolsTarget(cdpPort);
    await expect.poll(() => tabDevTools(shell, secondTabId)).toMatchObject({ open: true, dock: 'right' });
    await expect.poll(() => tabDevTools(shell, activeConsoleTabId)).toMatchObject({ open: true, dock: 'right' });
    await shell.keyboard.press('F12');
    await expect.poll(() => tabDevTools(shell, secondTabId)).toMatchObject({ open: false, dock: 'right' });
    await expect.poll(() => tabDevTools(shell, activeConsoleTabId)).toMatchObject({ open: true, dock: 'right' });

    await shell.evaluate(async (tabId) => window.multiBrowser.activateTab(tabId), activeConsoleTabId);
    await expect.poll(() => activeTabDevToolsOpen(shell)).toBe(true);

    const consoleMessages: Array<{ type: string; text: string }> = [];
    consolePage.on('console', (message) => consoleMessages.push({ type: message.type(), text: message.text() }));
    await consolePage.reload();
    await expect.poll(() => consoleMessages.map((message) => `${message.type}:${message.text}`)).toEqual(
      expect.arrayContaining([
        'log:multi-browser fixture console log',
        'warning:multi-browser fixture console warn',
        'error:multi-browser fixture console error'
      ])
    );
    expect(consoleMessages.filter((message) => isPreloadBundleError(message.text))).toEqual([]);

    const networkEvents: Array<{ method: string; url: string; status: number }> = [];
    consolePage.on('response', (response) => {
      if (response.url().includes('/network/')) {
        networkEvents.push({
          method: response.request().method(),
          url: response.url(),
          status: response.status()
        });
      }
    });
    await navigateAddress(shell, browser, `${fixtureServer.baseUrl}/network`);
    await expect.poll(() => networkEvents).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ method: 'GET', url: `${fixtureServer.baseUrl}/network/success`, status: 200 }),
        expect.objectContaining({ method: 'GET', url: `${fixtureServer.baseUrl}/network/not-found`, status: 404 }),
        expect.objectContaining({ method: 'POST', url: `${fixtureServer.baseUrl}/network/post`, status: 200 })
      ])
    );

    const initial = await shell.evaluate(async () => window.multiBrowser.testGetStateSnapshot?.());
    const adminId = initial?.activeContainerId;
    if (!adminId) {
      throw new Error('Expected default Admin container');
    }
    await navigateAddress(shell, browser, `${fixtureServer.baseUrl}/storage?user=admin_devtools`);
    const adminStoragePage = await navigateAddress(shell, browser, `${fixtureServer.baseUrl}/whoami?slot=admin-devtools`);
    await expect.poll(() => readStorageState(adminStoragePage)).toMatchObject({
      localUser: 'admin_devtools',
      sessionUser: 'admin_devtools',
      storageUser: 'admin_devtools',
      cacheUser: 'admin_devtools',
      indexedStorageUser: 'admin_devtools'
    });

    const withTester = await shell.evaluate(async () =>
      window.multiBrowser.createContainer({ groupId: 'g_work', name: 'Tester DevTools', color: '#ff6a00' })
    );
    const testerId = withTester?.activeContainerId;
    if (!testerId || testerId === adminId) {
      throw new Error('Expected Tester DevTools container to become active');
    }
    await navigateAddress(shell, browser, `${fixtureServer.baseUrl}/storage?user=tester_devtools`);
    const testerStoragePage = await navigateAddress(shell, browser, `${fixtureServer.baseUrl}/whoami?slot=tester-devtools`);
    await expect.poll(() => readStorageState(testerStoragePage)).toMatchObject({
      localUser: 'tester_devtools',
      sessionUser: 'tester_devtools',
      storageUser: 'tester_devtools',
      cacheUser: 'tester_devtools',
      indexedStorageUser: 'tester_devtools'
    });

    await shell.evaluate(async (containerId) => window.multiBrowser.activateContainer(containerId), adminId);
    const adminAgainPage = await navigateAddress(shell, browser, `${fixtureServer.baseUrl}/whoami?slot=admin-again-devtools`);
    await expect.poll(() => readStorageState(adminAgainPage)).toMatchObject({
      localUser: 'admin_devtools',
      sessionUser: 'admin_devtools',
      storageUser: 'admin_devtools',
      cacheUser: 'admin_devtools',
      indexedStorageUser: 'admin_devtools'
    });
    await waitForDevToolsTarget(cdpPort);
    await shell.screenshot({ path: 'tests/artifacts/e2e-022-025-native-devtools.png', fullPage: true });
  } finally {
    await browser?.close().catch(() => undefined);
    await killProcessTree(appProcess);
    await fixtureServer.close();
    await removeTestUserDataDir(userDataDir);
  }
});

test('opens right DevTools when F12 is pressed while native browser content has focus', async () => {
  const userDataDir = createTestUserDataDir('multi-browser-native-content-f12-devtools');
  const fixtureServer = await startFixtureServer();
  const exePath = getCompiledAppExePath();
  const cdpPort = await getFreePort();
  const appProcess = launchCompiledApp({ exePath, cdpPort, userDataDir, fixtureBaseUrl: fixtureServer.baseUrl });
  let browser: Browser | null = null;

  try {
    await waitForCdp(cdpPort, appProcess);
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`);
    const shell = await waitForRendererPage(browser);
    await expect(shell.getByText('Multi Browser')).toBeVisible();

    const contentPage = await navigateAddress(shell, browser, `${fixtureServer.baseUrl}/console`);
    await expect.poll(() => activeTabLastError(shell), { timeout: 5_000 }).toBeNull();
    await contentPage.bringToFront();
    await contentPage.locator('body').click({ position: { x: 16, y: 16 } });
    const sent = await shell.evaluate(async () => window.multiBrowser.testSendActiveTabF12?.());
    expect(sent).toEqual({ ok: true });

    await waitForDevToolsTarget(cdpPort);
    await expect.poll(() => activeTabDevToolsConfig(shell)).toMatchObject({ open: true, dock: 'right' });
    await shell.waitForTimeout(200);
    const closed = await shell.evaluate(async () => window.multiBrowser.testSendActiveTabF12?.());
    expect(closed).toEqual({ ok: true });
    await expect.poll(() => activeTabDevToolsConfig(shell)).toMatchObject({ open: false, dock: 'right' });

    await shell.getByTitle('底部 DevTools').click();
    await waitForDevToolsTarget(cdpPort);
    await expect.poll(() => activeTabDevToolsConfig(shell)).toMatchObject({ open: true, dock: 'bottom' });
    await shell.waitForTimeout(200);
    const closedBottom = await shell.evaluate(async () => window.multiBrowser.testSendActiveTabF12?.());
    expect(closedBottom).toEqual({ ok: true });
    await expect.poll(() => activeTabDevToolsConfig(shell)).toMatchObject({ open: false, dock: 'bottom' });
  } finally {
    await browser?.close().catch(() => undefined);
    await killProcessTree(appProcess);
    await fixtureServer.close();
    await removeTestUserDataDir(userDataDir);
  }
});

test('closes native DevTools when F12 is pressed while the DevTools frontend has focus', async () => {
  const userDataDir = createTestUserDataDir('multi-browser-native-devtools-f12-toggle-from-devtools');
  const fixtureServer = await startFixtureServer();
  const exePath = getCompiledAppExePath();
  const cdpPort = await getFreePort();
  const appProcess = launchCompiledApp({ exePath, cdpPort, userDataDir, fixtureBaseUrl: fixtureServer.baseUrl });
  let browser: Browser | null = null;

  try {
    await waitForCdp(cdpPort, appProcess);
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`);
    const shell = await waitForRendererPage(browser);
    await expect(shell.getByText('Multi Browser')).toBeVisible();

    const contentPage = await navigateAddress(shell, browser, `${fixtureServer.baseUrl}/console`);
    await contentPage.bringToFront();
    await contentPage.locator('body').click({ position: { x: 16, y: 16 } });
    const opened = await shell.evaluate(async () => window.multiBrowser.testSendActiveTabF12?.());
    expect(opened).toEqual({ ok: true });

    const devToolsPage = await waitForDevToolsPage(browser);
    await expect.poll(() => activeTabDevToolsConfig(shell)).toMatchObject({ open: true, dock: 'right' });
    await shell.waitForTimeout(200);

    await devToolsPage.bringToFront();
    await shell.waitForTimeout(300);
    const closed = await shell.evaluate(async () => window.multiBrowser.testSendActiveTabDevToolsF12?.());
    expect(closed).toEqual({ ok: true });

    await expect.poll(() => activeTabDevToolsConfig(shell)).toMatchObject({ open: false, dock: 'right' });
  } finally {
    await browser?.close().catch(() => undefined);
    await killProcessTree(appProcess);
    await fixtureServer.close();
    await removeTestUserDataDir(userDataDir);
  }
});

test('keeps DevTools closed after closing it from the DevTools UI and switching tabs', async () => {
  const userDataDir = createTestUserDataDir('multi-browser-native-devtools-close-ui-tab-switch');
  const fixtureServer = await startFixtureServer();
  const exePath = getCompiledAppExePath();
  const cdpPort = await getFreePort();
  const appProcess = launchCompiledApp({ exePath, cdpPort, userDataDir, fixtureBaseUrl: fixtureServer.baseUrl });
  let browser: Browser | null = null;

  try {
    await waitForCdp(cdpPort, appProcess);
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`);
    const shell = await waitForRendererPage(browser);
    await expect(shell.getByText('Multi Browser')).toBeVisible();

    await navigateAddress(shell, browser, `${fixtureServer.baseUrl}/console`);
    const firstTabId = await activeTabId(shell);
    if (!firstTabId) {
      throw new Error('Expected first tab id');
    }

    await shell.keyboard.press('F12');
    const devToolsPage = await waitForDevToolsPage(browser);
    await expect.poll(() => tabDevTools(shell, firstTabId)).toMatchObject({ open: true, dock: 'right' });

    await devToolsPage.close();
    await expect.poll(() => tabDevTools(shell, firstTabId)).toMatchObject({ open: false, dock: 'right' });

    await shell.evaluate(async () => window.multiBrowser.createActiveTab('https://www.google.com'));
    const secondTabId = await activeTabId(shell);
    if (!secondTabId || secondTabId === firstTabId) {
      throw new Error('Expected second tab id');
    }
    await shell.evaluate(async (tabId) => window.multiBrowser.activateTab(tabId), firstTabId);

    await expect.poll(() => activeTabId(shell)).toBe(firstTabId);
    await expect.poll(() => tabDevTools(shell, firstTabId)).toMatchObject({ open: false, dock: 'right' });
    await expect(shell.getByTitle('右侧 DevTools')).toHaveAttribute('aria-pressed', 'false');
  } finally {
    await browser?.close().catch(() => undefined);
    await killProcessTree(appProcess);
    await fixtureServer.close();
    await removeTestUserDataDir(userDataDir);
  }
});

async function navigateAddress(shell: Page, browser: Browser, input: string): Promise<Page> {
  await shell.getByRole('textbox', { name: '地址栏' }).fill(input);
  await shell.getByRole('textbox', { name: '地址栏' }).press('Enter');
  await expect.poll(() => activeTabUrl(shell), { timeout: 30_000 }).toBe(input);
  return waitForTabPage(browser, input);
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
  const deadline = Date.now() + 60_000;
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

async function waitForDevToolsTarget(port: number): Promise<void> {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    const response = await fetch(`http://127.0.0.1:${port}/json/list`);
    const targets = (await response.json()) as Array<{ url: string }>;
    if (targets.some((target) => target.url.startsWith('devtools://'))) {
      return;
    }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 250));
  }
  throw new Error('Timed out waiting for Chromium DevTools target');
}

async function waitForDevToolsPage(browser: Browser): Promise<Page> {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    for (const context of browser.contexts()) {
      for (const page of context.pages()) {
        if (page.url().startsWith('devtools://')) {
          await page.waitForLoadState('domcontentloaded').catch(() => undefined);
          return page;
        }
      }
    }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 250));
  }
  throw new Error('Timed out waiting for Chromium DevTools page');
}

async function activeTabUrl(shell: Page): Promise<string | null> {
  return shell.evaluate(async () => {
    const state = await window.multiBrowser.testGetStateSnapshot?.();
    if (!state?.activeContainerId) {
      return null;
    }
    const activeTabId = state.activeTabByContainer[state.activeContainerId];
    return state.tabs.find((tab) => tab.id === activeTabId)?.url ?? null;
  });
}

async function activeTabId(shell: Page): Promise<string | null> {
  return shell.evaluate(async () => {
    const state = await window.multiBrowser.testGetStateSnapshot?.();
    return state?.activeContainerId ? state.activeTabByContainer[state.activeContainerId] ?? null : null;
  });
}

async function activeTabDevToolsOpen(shell: Page): Promise<boolean | null> {
  return (await activeTabDevToolsConfig(shell))?.open ?? null;
}

async function activeTabDevToolsConfig(shell: Page): Promise<{ open: boolean; dock: string } | null> {
  return shell.evaluate(async () => {
    const state = await window.multiBrowser.testGetStateSnapshot?.();
    if (!state?.activeContainerId) {
      return null;
    }
    const activeTabId = state.activeTabByContainer[state.activeContainerId];
    return state.tabs.find((tab) => tab.id === activeTabId)?.devTools ?? null;
  });
}

async function tabDevTools(shell: Page, tabId: string): Promise<{ open: boolean; dock: string } | null> {
  return shell.evaluate(async (id) => {
    const state = await window.multiBrowser.testGetStateSnapshot?.();
    return state?.tabs.find((tab) => tab.id === id)?.devTools ?? null;
  }, tabId);
}

async function activeTabLastError(shell: Page): Promise<string | null> {
  return shell.evaluate(async () => {
    const state = await window.multiBrowser.testGetStateSnapshot?.();
    if (!state?.activeContainerId) {
      return null;
    }
    const activeTabId = state.activeTabByContainer[state.activeContainerId];
    return state.tabs.find((tab) => tab.id === activeTabId)?.lastError ?? null;
  });
}

function isPreloadBundleError(message: string): boolean {
  return message.includes('Unable to load preload script') || message.includes('module not found: ./chunks/');
}

async function readStorageState(page: Page): Promise<{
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
        getRequest.onsuccess = () => {
          resolve(typeof getRequest.result === 'string' ? getRequest.result : '');
          database.close();
        };
        getRequest.onerror = () => {
          resolve('');
          database.close();
        };
      };
    });

    return {
      localUser: localStorage.getItem('mb_storage_user') ?? localStorage.getItem('mb_user') ?? '',
      sessionUser: sessionStorage.getItem('mb_storage_user') ?? sessionStorage.getItem('mb_user') ?? '',
      storageUser: localStorage.getItem('mb_storage_user') ?? '',
      cacheUser: cacheResponse ? await cacheResponse.text() : '',
      indexedStorageUser
    };
  });
}
