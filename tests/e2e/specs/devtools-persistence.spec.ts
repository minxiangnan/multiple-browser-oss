import { chromium, expect, test } from '@playwright/test';
import type { Browser, Page } from '@playwright/test';
import type { TestStateSnapshot } from '../../../src/main/ipc/testIpc';
import { closeMainWindow, getCompiledAppExePath, getFreePort, killProcessTree, launchCompiledApp, waitForCdp } from '../helpers/launchApp';
import { createTestUserDataDir, removeTestUserDataDir } from '../helpers/userData';

test('persists bottom and right DevTools dock mode per container across restart', async () => {
  const userDataDir = createTestUserDataDir('multi-browser-devtools-persistence');
  const exePath = getCompiledAppExePath();
  let cdpPort = await getFreePort();
  let appProcess = launchCompiledApp({ exePath, cdpPort, userDataDir });
  let browser: Browser | null = null;

  try {
    await waitForCdp(cdpPort, appProcess);
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`);
    const shell = await waitForRendererPage(browser);
    await expect(shell.getByText('Multi Browser')).toBeVisible();

    const setup = await shell.evaluate(async () => {
      let workspace = await window.multiBrowser.createContainer({ groupId: 'g_work', name: 'Bottom Tools', color: '#ff6a00' });
      const admin = workspace?.containers.find((container) => container.name === 'Admin');
      const bottom = workspace?.containers.find((container) => container.name === 'Bottom Tools');
      if (!workspace || !admin || !bottom) {
        throw new Error('Expected DevTools persistence setup state');
      }
      return { adminId: admin.id, bottomId: bottom.id };
    });

    await expect(shell.getByTitle('独立窗口 DevTools')).toHaveCount(0);
    await expect(shell.getByTitle('缩小 DevTools')).toHaveCount(0);
    await expect(shell.getByTitle('扩大 DevTools')).toHaveCount(0);

    await activateContainer(shell, setup.adminId);
    await shell.getByTitle('右侧 DevTools').click();
    await waitForDevToolsTarget(cdpPort);
    await expectDevTools(shell, setup.adminId, { open: true, dock: 'right', size: 320 });
    await expectSidebarVisible(shell);
    await shell.getByTitle('右侧 DevTools').click();
    await expectDevTools(shell, setup.adminId, { open: false, dock: 'right', size: 320 });
    await expect(shell.getByTitle('右侧 DevTools')).toHaveAttribute('aria-pressed', 'false');
    await shell.getByTitle('右侧 DevTools').click();
    await waitForDevToolsTarget(cdpPort);
    await expectDevTools(shell, setup.adminId, { open: true, dock: 'right', size: 320 });
    await expectSidebarVisible(shell);

    await activateContainer(shell, setup.bottomId);
    await shell.getByTitle('底部 DevTools').click();
    await waitForDevToolsTarget(cdpPort);
    await expectDevTools(shell, setup.bottomId, { open: true, dock: 'bottom', size: 320 });
    await expectSidebarVisible(shell);
    await shell.getByTitle('底部 DevTools').click();
    await expectDevTools(shell, setup.bottomId, { open: false, dock: 'bottom', size: 320 });
    await expect(shell.getByTitle('底部 DevTools')).toHaveAttribute('aria-pressed', 'false');
    await shell.getByTitle('底部 DevTools').click();
    await waitForDevToolsTarget(cdpPort);
    await expectDevTools(shell, setup.bottomId, { open: true, dock: 'bottom', size: 320 });
    await shell.screenshot({ path: 'tests/artifacts/e2e-026-devtools-dock-size.png', fullPage: true });

    await closeMainWindow(shell);
    await waitForProcessExit(appProcess);
    await browser.close().catch(() => undefined);
    browser = null;

    cdpPort = await getFreePort();
    appProcess = launchCompiledApp({ exePath, cdpPort, userDataDir });
    await waitForCdp(cdpPort, appProcess);
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`);
    const restartedShell = await waitForRendererPage(browser);
    await expectSidebarVisible(restartedShell);

    await activateContainer(restartedShell, setup.adminId);
    await expectDevTools(restartedShell, setup.adminId, { open: true, dock: 'right', size: 320 });
    await expect(restartedShell.getByTitle('右侧 DevTools')).toHaveAttribute('aria-pressed', 'true');

    await activateContainer(restartedShell, setup.bottomId);
    await expectDevTools(restartedShell, setup.bottomId, { open: true, dock: 'bottom', size: 320 });
    await expect(restartedShell.getByTitle('底部 DevTools')).toHaveAttribute('aria-pressed', 'true');
    await expect(restartedShell.getByTitle('独立窗口 DevTools')).toHaveCount(0);
    await expect(restartedShell.getByTitle('缩小 DevTools')).toHaveCount(0);
    await expect(restartedShell.getByTitle('扩大 DevTools')).toHaveCount(0);
  } finally {
    await browser?.close().catch(() => undefined);
    await killProcessTree(appProcess);
    await removeTestUserDataDir(userDataDir);
  }
});

test('persists independent DevTools dock mode per tab across restart', async () => {
  const userDataDir = createTestUserDataDir('multi-browser-devtools-tab-persistence');
  const exePath = getCompiledAppExePath();
  let cdpPort = await getFreePort();
  let appProcess = launchCompiledApp({ exePath, cdpPort, userDataDir });
  let browser: Browser | null = null;

  try {
    await waitForCdp(cdpPort, appProcess);
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`);
    const shell = await waitForRendererPage(browser);
    await expect(shell.getByText('Multi Browser')).toBeVisible();

    const firstTabId = await getActiveTabId(shell);
    if (!firstTabId) {
      throw new Error('Expected initial active tab');
    }
    await shell.getByTitle('右侧 DevTools').click();
    await waitForDevToolsTarget(cdpPort);
    await expectTabDevTools(shell, firstTabId, { open: true, dock: 'right', size: 320 });

    await shell.evaluate(async () => window.multiBrowser.createActiveTab('https://example.test/second-tab'));
    const secondTabId = await getActiveTabId(shell);
    if (!secondTabId || secondTabId === firstTabId) {
      throw new Error('Expected second active tab');
    }
    await expectTabDevTools(shell, secondTabId, { open: false, dock: 'bottom', size: 320 });
    await shell.getByTitle('底部 DevTools').click();
    await waitForDevToolsTarget(cdpPort);
    await expectTabDevTools(shell, secondTabId, { open: true, dock: 'bottom', size: 320 });
    await expectTabDevTools(shell, firstTabId, { open: true, dock: 'right', size: 320 });

    await closeMainWindow(shell);
    await waitForProcessExit(appProcess);
    await browser.close().catch(() => undefined);
    browser = null;

    cdpPort = await getFreePort();
    appProcess = launchCompiledApp({ exePath, cdpPort, userDataDir });
    await waitForCdp(cdpPort, appProcess);
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`);
    const restartedShell = await waitForRendererPage(browser);

    await restartedShell.evaluate(async (tabId) => window.multiBrowser.activateTab(tabId), firstTabId);
    await waitForDevToolsTarget(cdpPort);
    await expectTabDevTools(restartedShell, firstTabId, { open: true, dock: 'right', size: 320 });
    await expect(restartedShell.getByTitle('右侧 DevTools')).toHaveAttribute('aria-pressed', 'true');

    await restartedShell.evaluate(async (tabId) => window.multiBrowser.activateTab(tabId), secondTabId);
    await waitForDevToolsTarget(cdpPort);
    await expectTabDevTools(restartedShell, secondTabId, { open: true, dock: 'bottom', size: 320 });
    await expect(restartedShell.getByTitle('底部 DevTools')).toHaveAttribute('aria-pressed', 'true');
  } finally {
    await browser?.close().catch(() => undefined);
    await killProcessTree(appProcess);
    await removeTestUserDataDir(userDataDir);
  }
});

async function activateContainer(shell: Page, containerId: string): Promise<void> {
  await shell.evaluate(async (id) => window.multiBrowser.activateContainer(id), containerId);
}

async function expectDevTools(
  shell: Page,
  containerId: string,
  expected: Partial<TestStateSnapshot['containers'][number]['devTools']>
): Promise<void> {
  await expect.poll(() => getContainerDevTools(shell, containerId)).toMatchObject(expected);
}

async function expectTabDevTools(
  shell: Page,
  tabId: string,
  expected: Partial<TestStateSnapshot['tabs'][number]['devTools']>
): Promise<void> {
  await expect.poll(() => getTabDevTools(shell, tabId)).toMatchObject(expected);
}

async function getContainerDevTools(
  shell: Page,
  containerId: string
): Promise<TestStateSnapshot['containers'][number]['devTools'] | null> {
  return shell.evaluate(async (id) => {
    const state = await window.multiBrowser.testGetStateSnapshot?.();
    return state?.containers.find((container) => container.id === id)?.devTools ?? null;
  }, containerId);
}

async function getActiveTabId(shell: Page): Promise<string | null> {
  return shell.evaluate(async () => {
    const state = await window.multiBrowser.testGetStateSnapshot?.();
    return state?.activeContainerId ? state.activeTabByContainer[state.activeContainerId] ?? null : null;
  });
}

async function getTabDevTools(
  shell: Page,
  tabId: string
): Promise<TestStateSnapshot['tabs'][number]['devTools'] | null> {
  return shell.evaluate(async (id) => {
    const state = await window.multiBrowser.testGetStateSnapshot?.();
    return state?.tabs.find((tab) => tab.id === id)?.devTools ?? null;
  }, tabId);
}

async function expectSidebarVisible(shell: Page): Promise<void> {
  await expect(shell.locator('.sidebar')).toBeVisible();
  await expect(shell.locator('.rail')).toHaveCount(0);
  await expect(shell.getByTitle('收起侧栏')).toHaveCount(0);
  await expect(shell.getByTitle('展开侧栏')).toHaveCount(0);
  await expect.poll(async () => {
    const state = await shell.evaluate(async () => window.multiBrowser.testGetStateSnapshot?.());
    return state?.ui.sidebarCollapsed ?? false;
  }).toBe(false);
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
