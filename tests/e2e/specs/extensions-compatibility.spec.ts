import { chromium, expect, test } from '@playwright/test';
import type { Browser, Page } from '@playwright/test';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getCompiledAppExePath, getFreePort, killProcessTree, launchCompiledApp, waitForCdp } from '../helpers/launchApp';
import { createTestUserDataDir, removeDirectoryWithRetry, removeTestUserDataDir } from '../helpers/userData';

test('loads Chrome extensions per container, isolates popup storage, updates permissions, and restores scope', async () => {
  test.setTimeout(150_000);

  const userDataDir = createTestUserDataDir('multi-browser-extension-compatibility');
  const extensionSourceDir = join(tmpdir(), `multi-browser-extension-compat-${Date.now()}`);
  createStorageFixtureExtension(extensionSourceDir, '1.0.0', ['storage'], ['<all_urls>']);

  const exePath = getCompiledAppExePath();
  const cdpPort = await getFreePort();
  let appProcess = launchCompiledApp({ exePath, cdpPort, userDataDir });
  let browser: Browser | null = null;

  try {
    await waitForCdp(cdpPort, appProcess);
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`);
    const shell = await waitForRendererPage(browser);
    await expect(shell.getByText('Multi Browser')).toBeVisible();

    const adminId = await getActiveContainerId(shell);
    if (!adminId) {
      throw new Error('Expected an active Admin container');
    }
    const clientId = await shell.evaluate(async () => {
      const workspace = await window.multiBrowser.createContainer({
        groupId: 'g_work',
        name: 'Extension Client',
        color: '#ff6a00'
      });
      return workspace?.activeContainerId ?? null;
    });
    if (!clientId) {
      throw new Error('Expected Extension Client container to be created');
    }

    let workspace = await shell.evaluate(async (path) => window.multiBrowser.installUnpackedExtension({ path }), extensionSourceDir);
    let extension = workspace?.extensions.find((item) => item.name === 'Fixture Storage Helper');
    if (!workspace || !extension) {
      throw new Error('Expected fixture extension to be installed');
    }
    const extensionId = extension.id;
    const managedPath = extension.managedPath;

    await expect(shell.getByTitle('Fixture Storage Helper')).toBeVisible();
    await shell.getByTitle('Fixture Storage Helper').click();
    let popup = await waitForExtensionPopupPage(browser, 'Fixture Storage Helper Popup');
    await expect(popup.locator('#stored-value')).toHaveText('empty');
    await popup.locator('#extension-user').fill('client_ext');
    await popup.getByRole('button', { name: 'Save value' }).click();
    await expect(popup.locator('#stored-value')).toHaveText('client_ext');
    await popup.close();

    await shell.evaluate(async (containerId) => window.multiBrowser.activateContainer(containerId), adminId);
    await expect(shell.getByTitle('Fixture Storage Helper')).toBeVisible();
    await shell.getByTitle('Fixture Storage Helper').click();
    popup = await waitForExtensionPopupPage(browser, 'Fixture Storage Helper Popup');
    await expect(popup.locator('#stored-value')).toHaveText('empty');
    await popup.close();

    workspace = await shell.evaluate(
      async ({ id, containerId }) =>
        window.multiBrowser.setExtensionScope(id, { type: 'selected-containers', containerIds: [containerId] }),
      { id: extensionId, containerId: clientId }
    );
    extension = workspace?.extensions.find((item) => item.id === extensionId);
    expect(extension).toMatchObject({
      installScope: { type: 'selected-containers', containerIds: [clientId] }
    });
    await expect(shell.getByTitle('Fixture Storage Helper')).toHaveCount(0);
    await expect
      .poll(async () => shell.evaluate((id) => window.multiBrowser.openExtensionPopup(id), extensionId))
      .toMatchObject({ ok: false });

    await shell.evaluate(async (containerId) => window.multiBrowser.activateContainer(containerId), clientId);
    await expect(shell.getByTitle('Fixture Storage Helper')).toBeVisible();

    createStorageFixtureExtension(extensionSourceDir, '1.1.0', ['storage', 'tabs'], ['<all_urls>', 'https://example.com/*']);
    copyFixtureManifestToManagedPath(extensionSourceDir, managedPath);
    const reloadResult = await shell.evaluate(async () => window.multiBrowser.reloadExtensions());
    expect(reloadResult.failed).toEqual([]);
    extension = reloadResult.workspace?.extensions.find((item) => item.id === extensionId);
    expect(extension).toMatchObject({
      id: extensionId,
      managedPath,
      version: '1.1.0',
      installScope: { type: 'selected-containers', containerIds: [clientId] },
      grantedPermissions: ['storage', 'tabs'],
      grantedHostPermissions: ['<all_urls>', 'https://example.com/*']
    });

    await shell.getByTitle('扩展程序').click();
    await shell.getByRole('menu', { name: '扩展程序菜单' }).getByRole('menuitem', { name: '管理扩展程序' }).click();
    const extensionPage = shell.getByRole('region', { name: '扩展程序' });
    await expect(extensionPage).toContainText('Fixture Storage Helper');
    const extensionCard = extensionPage.locator('article').filter({ hasText: 'Fixture Storage Helper' });
    await extensionCard.getByRole('button', { name: '详情 Fixture Storage Helper' }).click();
    const details = shell.getByRole('dialog', { name: '扩展详情' });
    await expect(details).toContainText('1.1.0');
    await expect(details).toContainText('tabs');
    await expect(details).toContainText('https://example.com/*');
    await expect(details).toContainText('Extension Client');
    await expect(details.getByRole('button', { name: '调试 Action Popup' })).toBeEnabled();
    await details.getByRole('button', { name: '调试 Action Popup' }).click();
    popup = await waitForExtensionPopupPage(browser, 'Fixture Storage Helper Popup');
    await expect(popup.locator('#stored-value')).toHaveText('client_ext');
    await popup.close();

    const persistedWorkspace = await shell.evaluate(async () => window.multiBrowser.stateGet());
    const persistedExtension = persistedWorkspace.extensions.find((item) => item.id === extensionId);
    expect(persistedExtension).toMatchObject({
      version: '1.1.0',
      managedPath,
      grantedPermissions: ['storage', 'tabs'],
      installScope: { type: 'selected-containers', containerIds: [clientId] }
    });

    await browser.close();
    browser = null;
    await killProcessTree(appProcess);

    const restartPort = await getFreePort();
    appProcess = launchCompiledApp({ exePath, cdpPort: restartPort, userDataDir });
    await waitForCdp(restartPort, appProcess);
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${restartPort}`);
    const restartedShell = await waitForRendererPage(browser);
    const restored = await restartedShell.evaluate(async () => window.multiBrowser.stateGet());
    const restoredExtension = restored.extensions.find((item) => item.id === extensionId);
    expect(restoredExtension).toMatchObject({
      version: '1.1.0',
      managedPath,
      installScope: { type: 'selected-containers', containerIds: [clientId] }
    });
    await restartedShell.evaluate(async (containerId) => window.multiBrowser.activateContainer(containerId), adminId);
    await expect(restartedShell.getByTitle('Fixture Storage Helper')).toHaveCount(0);
    await restartedShell.evaluate(async (containerId) => window.multiBrowser.activateContainer(containerId), clientId);
    await expect(restartedShell.getByTitle('Fixture Storage Helper')).toBeVisible();
  } finally {
    await browser?.close().catch(() => undefined);
    await killProcessTree(appProcess);
    await removeTestUserDataDir(userDataDir);
    await removeDirectoryWithRetry(extensionSourceDir);
  }
});

function createStorageFixtureExtension(root: string, version: string, permissions: string[], hostPermissions: string[]): void {
  mkdirSync(root, { recursive: true });
  writeFileSync(
    join(root, 'manifest.json'),
    JSON.stringify(
      {
        manifest_version: 3,
        name: 'Fixture Storage Helper',
        version,
        description: 'Fixture extension that uses chrome.storage.local in its popup.',
        permissions,
        host_permissions: hostPermissions,
        action: {
          default_title: 'Fixture Storage Helper',
          default_popup: 'popup.html'
        },
        background: {
          service_worker: 'background.js'
        }
      },
      null,
      2
    )
  );
  writeFileSync(join(root, 'background.js'), "chrome.runtime.onInstalled.addListener(() => {});\n");
  writeFileSync(
    join(root, 'popup.html'),
    `<!doctype html>
<html>
  <head><meta charset="utf-8"><title>Fixture Storage Helper Popup</title></head>
  <body>
    <h1>Fixture Storage Helper Popup</h1>
    <label>Value <input id="extension-user" /></label>
    <button id="save-value">Save value</button>
    <output id="stored-value">loading</output>
    <script src="popup.js"></script>
  </body>
</html>`
  );
  writeFileSync(
    join(root, 'popup.js'),
    `const input = document.querySelector('#extension-user');
const output = document.querySelector('#stored-value');
function render() {
  chrome.storage.local.get(['extension_user'], (result) => {
    output.textContent = result.extension_user || 'empty';
  });
}
document.querySelector('#save-value').addEventListener('click', () => {
  chrome.storage.local.set({ extension_user: input.value }, render);
});
render();
`
  );
}

function copyFixtureManifestToManagedPath(sourceDir: string, managedPath: string): void {
  rmSync(join(managedPath, 'manifest.json'), { force: true });
  rmSync(join(managedPath, 'popup.html'), { force: true });
  rmSync(join(managedPath, 'popup.js'), { force: true });
  rmSync(join(managedPath, 'background.js'), { force: true });
  createStorageFixtureExtension(managedPath, '1.1.0', ['storage', 'tabs'], ['<all_urls>', 'https://example.com/*']);
  void sourceDir;
}

async function waitForRendererPage(browser: Browser): Promise<Page> {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    for (const context of browser.contexts()) {
      for (const page of context.pages()) {
        if (!page.url().startsWith('devtools://') && !page.url().startsWith('http') && !page.url().startsWith('chrome-extension://')) {
          await page.waitForLoadState('domcontentloaded').catch(() => undefined);
          return page;
        }
      }
    }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 250));
  }
  throw new Error('Timed out waiting for renderer page from compiled app');
}

async function waitForExtensionPopupPage(browser: Browser, expectedText: string): Promise<Page> {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    for (const context of browser.contexts()) {
      for (const page of context.pages()) {
        if (page.url().startsWith('chrome-extension://')) {
          await page.waitForLoadState('domcontentloaded').catch(() => undefined);
          if ((await page.getByText(expectedText).count()) > 0) {
            return page;
          }
        }
      }
    }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 250));
  }
  throw new Error(`Timed out waiting for extension popup page containing: ${expectedText}`);
}

async function getActiveContainerId(shell: Page): Promise<string | null> {
  return shell.evaluate(async () => (await window.multiBrowser.stateGet()).activeContainerId);
}
