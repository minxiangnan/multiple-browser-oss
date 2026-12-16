import { chromium, expect, test } from '@playwright/test';
import type { Browser, Page } from '@playwright/test';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { WorkspaceState } from '../../../src/shared/types';
import { startFixtureServer } from '../fixtures/server';
import { getCompiledAppExePath, getFreePort, killProcessTree, launchCompiledApp, waitForCdp } from '../helpers/launchApp';
import { createTestUserDataDir, removeDirectoryWithRetry, removeTestUserDataDir } from '../helpers/userData';

test('restores a full workspace after forced process exit without reviving deleted containers', async () => {
  test.setTimeout(180_000);

  const userDataDir = createTestUserDataDir('multi-browser-session-restore');
  const extensionSourceDir = join(tmpdir(), `multi-browser-restore-extension-${Date.now()}`);
  createRestoreFixtureExtension(extensionSourceDir);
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

    const setup = await shell.evaluate(async (baseUrl) => {
      const api = window.multiBrowser;
      const workGroupId = 'g_work';
      let workspace = await api.createGroup('客户环境');
      workspace = await api.createGroup('临时复现');
      const clientGroupId = workspace!.groups.find((group) => group.name === '客户环境')!.id;
      const reproGroupId = workspace!.groups.find((group) => group.name === '临时复现')!.id;

      workspace = await api.createContainer({ groupId: workGroupId, name: 'Work Ops', color: '#2563eb' });
      const workOpsId = workspace!.activeContainerId!;
      workspace = await api.createContainer({ groupId: clientGroupId, name: 'Client A', color: '#f5222d' });
      const clientAId = workspace!.activeContainerId!;
      workspace = await api.createContainer({ groupId: clientGroupId, name: 'Client B', color: '#f6ad00' });
      const clientBId = workspace!.activeContainerId!;
      workspace = await api.createContainer({ groupId: reproGroupId, name: 'Repro A', color: '#16a34a' });
      const reproAId = workspace!.activeContainerId!;
      workspace = await api.createContainer({ groupId: reproGroupId, name: 'Repro B', color: '#7c3aed' });
      const reproBId = workspace!.activeContainerId!;
      workspace = await api.createContainer({ groupId: reproGroupId, name: 'Deleted Restore Probe', color: '#94a3b8' });
      const deletedId = workspace!.activeContainerId!;

      await api.deleteContainer(deletedId);

      const containerUrls = [
        ['c_admin', `${baseUrl}/login?user=restore_admin`, `${baseUrl}/title?name=AdminRestore`],
        [workOpsId, `${baseUrl}/title?name=WorkOpsOne`, `${baseUrl}/title?name=WorkOpsTwo`],
        [clientAId, `${baseUrl}/permission`, `${baseUrl}/title?name=ClientASecond`],
        [clientBId, `${baseUrl}/title?name=ClientBOne`, `${baseUrl}/title?name=ClientBTwo`],
        [reproAId, `${baseUrl}/title?name=ReproAOne`, `${baseUrl}/title?name=ReproATwo`],
        [reproBId, `${baseUrl}/title?name=ReproBOne`, `${baseUrl}/title?name=ReproBTwo`]
      ] as const;

      for (const [containerId, firstUrl, secondUrl] of containerUrls) {
        workspace = await api.activateContainer(containerId);
        workspace = await api.navigateActiveTab(firstUrl);
        workspace = await api.createActiveTab(secondUrl);
      }

      await api.activateContainer(clientAId);
      await api.updateActiveViewport({ presetId: 'custom', width: 1366, height: 768, scale: 1.25, rotated: false, fitToWindow: false });
      await api.setActiveDevTools({ open: true, dock: 'right', size: 420, lastPanel: 'application' });

      await api.activateContainer(reproBId);
      await api.updateActiveViewport({ presetId: 'iphone_15', width: 393, height: 852, scale: 0.8, rotated: true, fitToWindow: false });

      return { clientAId, clientBId, deletedId, reproBId, workOpsId };
    }, fixtureServer.baseUrl);

    await shell.evaluate(
      async ({ loginUrl }) => {
        await window.multiBrowser.activateContainer('c_admin');
        const state = await window.multiBrowser.stateGet();
        const loginTab = state.tabs.find((tab) => tab.containerId === 'c_admin' && tab.url === loginUrl);
        if (!loginTab) {
          throw new Error('Expected Admin login tab');
        }
        await window.multiBrowser.activateTab(loginTab.id);
      },
      { loginUrl: `${fixtureServer.baseUrl}/login?user=restore_admin` }
    );
    await waitForTabPage(browser, `${fixtureServer.baseUrl}/login?user=restore_admin`);

    await shell.evaluate(
      async ({ clientAId, permissionUrl }) => {
        await window.multiBrowser.activateContainer(clientAId);
        const state = await window.multiBrowser.stateGet();
        const permissionTab = state.tabs.find((tab) => tab.containerId === clientAId && tab.url === permissionUrl);
        if (!permissionTab) {
          throw new Error('Expected Client A permission tab');
        }
        await window.multiBrowser.activateTab(permissionTab.id);
      },
      { clientAId: setup.clientAId, permissionUrl: `${fixtureServer.baseUrl}/permission` }
    );
    const permissionPage = await waitForTabPage(browser, `${fixtureServer.baseUrl}/permission`);
    await permissionPage.getByRole('button', { name: 'Request permissions' }).click();
    await expect(permissionPage.locator('#notification-result')).toHaveText('granted');
    await shell.evaluate(
      async ({ clientAId, secondUrl }) => {
        const state = await window.multiBrowser.stateGet();
        const secondTab = state.tabs.find((tab) => tab.containerId === clientAId && tab.url === secondUrl);
        if (!secondTab) {
          throw new Error('Expected Client A second tab');
        }
        await window.multiBrowser.activateTab(secondTab.id);
      },
      { clientAId: setup.clientAId, secondUrl: `${fixtureServer.baseUrl}/title?name=ClientASecond` }
    );

    const installed = await shell.evaluate(
      async ({ path, clientAId }) => {
        let workspace = await window.multiBrowser.installUnpackedExtension({ path });
        const extension = workspace?.extensions.find((item) => item.name === 'Restore Fixture Extension');
        if (!extension) {
          return null;
        }
        workspace = await window.multiBrowser.setExtensionScope(extension.id, {
          type: 'selected-containers',
          containerIds: ['c_admin', clientAId]
        });
        return { workspace, extensionId: extension.id };
      },
      { path: extensionSourceDir, clientAId: setup.clientAId }
    );
    if (!installed?.workspace) {
      throw new Error('Expected restore fixture extension to install');
    }
    await shell.evaluate(async (containerId) => window.multiBrowser.activateContainer(containerId), setup.reproBId);

    await browser.close();
    browser = null;
    await killProcessTree(appProcess);

    cdpPort = await getFreePort();
    appProcess = launchCompiledApp({ exePath, cdpPort, userDataDir, fixtureBaseUrl: fixtureServer.baseUrl });
    await waitForCdp(cdpPort, appProcess);
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`);
    const restartedShell = await waitForRendererPage(browser);
    const restored = await restartedShell.evaluate(async () => window.multiBrowser.stateGet());

    expect(restored.groups.map((group) => group.name).sort()).toEqual(['临时复现', '客户环境', '工作账号'].sort());
    expect(restored.containers.map((container) => container.name).sort()).toEqual(
      ['Admin', 'Client A', 'Client B', 'Repro A', 'Repro B', 'Work Ops'].sort()
    );
    expect(restored.containers.some((container) => container.id === setup.deletedId)).toBe(false);
    expect(containerTabUrls(restored, 'c_admin')).toContain(`${fixtureServer.baseUrl}/login?user=restore_admin`);
    expect(containerTabUrls(restored, setup.clientAId)).toEqual([
      `${fixtureServer.baseUrl}/permission`,
      `${fixtureServer.baseUrl}/title?name=ClientASecond`
    ]);
    expect(restored.activeContainerId).toBe(setup.reproBId);
    expect(restored.activeTabByContainer[setup.clientAId]).toBe(
      restored.tabs.find((tab) => tab.containerId === setup.clientAId && tab.url.endsWith('ClientASecond'))?.id
    );
    expect(restored.containers.find((container) => container.id === setup.clientAId)?.viewport).toMatchObject({
      presetId: 'custom',
      width: 1366,
      height: 768,
      scale: 1.25
    });
    expect(restored.containers.find((container) => container.id === setup.clientAId)?.devTools).toMatchObject({
      open: true,
      dock: 'right',
      size: 420,
      lastPanel: 'application'
    });
    expect(restored.containers.find((container) => container.id === setup.reproBId)?.viewport).toMatchObject({
      presetId: 'iphone_15',
      rotated: true,
      scale: 0.8
    });
    expect(
      restored.containers.find((container) => container.id === setup.clientAId)?.permissions.sitePermissions[fixtureServer.baseUrl]
    ).toMatchObject({ notifications: 'allow' });
    expect(restored.extensions.find((extension) => extension.id === installed.extensionId)).toMatchObject({
      name: 'Restore Fixture Extension',
      installScope: { type: 'selected-containers', containerIds: ['c_admin', setup.clientAId] }
    });

    await restartedShell.evaluate(async (containerId) => window.multiBrowser.activateContainer(containerId), 'c_admin');
    const adminWhoami = await navigateActiveTab(restartedShell, browser, `${fixtureServer.baseUrl}/whoami`);
    await expect.poll(() => readCookieUser(adminWhoami)).toBe('restore_admin');
  } finally {
    await browser?.close().catch(() => undefined);
    await killProcessTree(appProcess);
    await fixtureServer.close();
    await removeTestUserDataDir(userDataDir);
    await removeDirectoryWithRetry(extensionSourceDir);
  }
});

function createRestoreFixtureExtension(root: string): void {
  mkdirSync(root, { recursive: true });
  writeFileSync(
    join(root, 'manifest.json'),
    JSON.stringify(
      {
        manifest_version: 3,
        name: 'Restore Fixture Extension',
        version: '1.0.0',
        permissions: ['storage'],
        host_permissions: ['<all_urls>'],
        action: {
          default_title: 'Restore Fixture Extension',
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
  writeFileSync(join(root, 'popup.html'), '<!doctype html><html><body>Restore Fixture Extension Popup</body></html>');
}

function containerTabUrls(workspace: WorkspaceState, containerId: string): string[] {
  return workspace.tabs.filter((tab) => tab.containerId === containerId).map((tab) => tab.url);
}

async function navigateActiveTab(shell: Page, browser: Browser, url: string): Promise<Page> {
  await shell.getByRole('textbox', { name: '地址栏' }).fill(url);
  await shell.getByRole('textbox', { name: '地址栏' }).press('Enter');
  return waitForTabPage(browser, url);
}

async function readCookieUser(page: Page): Promise<string> {
  return page.locator('#cookie-user').textContent().then((value) => value ?? '');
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
