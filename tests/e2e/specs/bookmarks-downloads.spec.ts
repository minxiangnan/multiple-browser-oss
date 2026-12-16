import { chromium, expect, test } from '@playwright/test';
import type { Browser, Page } from '@playwright/test';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { rmSync } from 'node:fs';
import type { DownloadItemState, WorkspaceState } from '../../../src/shared/types';
import { startFixtureServer } from '../fixtures/server';
import { getCompiledAppExePath, getFreePort, killProcessTree, launchCompiledApp, waitForCdp } from '../helpers/launchApp';
import { createTestUserDataDir, removeTestUserDataDir } from '../helpers/userData';

test('shares bookmarks globally while downloads stay attributed to the triggering container', async () => {
  const userDataDir = createTestUserDataDir('multi-browser-bookmarks-downloads');
  const downloadFilename = `multi-browser-s08-${Date.now()}.txt`;
  const slowDownloadFilename = `slow-${downloadFilename}`;
  const fixtureServer = await startFixtureServer({ downloadFilename });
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

    const adminId = await getActiveContainerId(shell);
    await navigateActiveTab(shell, browser, `${fixtureServer.baseUrl}/login?user=bookmark_admin`);
    const whoamiUrl = `${fixtureServer.baseUrl}/whoami?slot=bookmark`;
    await navigateActiveTab(shell, browser, whoamiUrl);

    await shell.getByTitle('打开收藏夹').click();
    await shell.locator('.bookmarkScope').getByText('全局').click();
    await shell.getByRole('button', { name: '收藏当前页面' }).click();
    const bookmarkPanel = shell.getByRole('dialog', { name: '收藏夹' });
    await expect(bookmarkPanel).toContainText('Fixture Whoami');
    await bookmarkPanel.getByRole('button', { name: '新增' }).click();
    await bookmarkPanel.getByRole('textbox', { name: '收藏标题' }).fill('Manual Docs');
    await bookmarkPanel.getByRole('textbox', { name: '收藏 URL' }).fill(`${fixtureServer.baseUrl}/title?name=ManualDocs`);
    await bookmarkPanel.getByRole('button', { name: '创建收藏' }).click();
    await expect(bookmarkPanel).toContainText('Manual Docs');
    await bookmarkPanel.getByRole('textbox', { name: '搜索收藏' }).fill('Manual');
    await expect(bookmarkPanel).toContainText('Manual Docs');
    await expect(bookmarkPanel.getByRole('button', { name: /打开 Fixture Whoami/ })).toHaveCount(0);
    await bookmarkPanel.getByRole('button', { name: '编辑收藏 Manual Docs' }).click();
    await bookmarkPanel.getByRole('textbox', { name: '收藏标题' }).fill('Manual Docs Edited');
    await bookmarkPanel.getByRole('textbox', { name: '收藏 URL' }).fill(`${fixtureServer.baseUrl}/title?name=ManualDocsEdited`);
    await bookmarkPanel.getByRole('button', { name: '保存收藏' }).click();
    await expect(bookmarkPanel).toContainText('Manual Docs Edited');
    await expect.poll(async () => (await getWorkspace(shell)).bookmarks.map((bookmark) => bookmark.title)).toContain('Manual Docs Edited');
    await bookmarkPanel.getByRole('button', { name: '删除收藏 Manual Docs Edited' }).click();
    await expect(bookmarkPanel).not.toContainText('Manual Docs Edited');
    await expect.poll(async () => (await getWorkspace(shell)).bookmarks.map((bookmark) => bookmark.title)).not.toContain('Manual Docs Edited');
    await bookmarkPanel.getByRole('textbox', { name: '搜索收藏' }).fill('');
    await expect(bookmarkPanel).toContainText('Fixture Whoami');
    await shell.getByTitle('打开收藏夹').click();
    await expect(shell.getByRole('dialog', { name: '收藏夹' })).toHaveCount(0);
    await navigateActiveTab(shell, browser, `${fixtureServer.baseUrl}/title?name=AdminAway`);

    const clientId = await shell.evaluate(async () => {
      const workspace = await window.multiBrowser.createContainer({ groupId: 'g_work', name: 'Bookmark Client', color: '#ff6a00' });
      return workspace?.activeContainerId ?? null;
    });
    if (!clientId) {
      throw new Error('Expected Bookmark Client container to be active');
    }

    await navigateActiveTab(shell, browser, `${fixtureServer.baseUrl}/login?user=bookmark_client`);
    await shell.getByTitle('打开收藏夹').click();
    await expect(bookmarkPanel).toContainText('暂无收藏');
    await bookmarkPanel.getByText('全局', { exact: true }).click();
    await expect(shell.getByRole('dialog', { name: '收藏夹' })).toContainText('Fixture Whoami');
    const beforeBookmarkOpen = await getWorkspace(shell);
    const activeClientTabBefore = beforeBookmarkOpen.activeTabByContainer[clientId];
    const clientTabCountBefore = beforeBookmarkOpen.tabs.filter((tab) => tab.containerId === clientId).length;
    await shell.getByRole('button', { name: /打开 Fixture Whoami/ }).click();
    const clientWhoami = await waitForTabPage(browser, whoamiUrl);
    const afterBookmarkOpen = await getWorkspace(shell);
    const openedClientTab = afterBookmarkOpen.tabs.find((tab) => tab.id === activeClientTabBefore);
    expect(afterBookmarkOpen.tabs.filter((tab) => tab.containerId === clientId)).toHaveLength(clientTabCountBefore);
    expect(afterBookmarkOpen.activeTabByContainer[clientId]).toBe(activeClientTabBefore);
    expect(openedClientTab?.url).toBe(whoamiUrl);
    await expect(shell.getByRole('dialog', { name: '收藏夹' })).toHaveCount(0);
    await expect.poll(() => readWhoami(clientWhoami)).toMatchObject({
      cookieUser: 'bookmark_client',
      localUser: 'bookmark_client'
    });

    const bookmarkState = await getWorkspace(shell);
    expect(bookmarkState.bookmarks).toHaveLength(1);
    expect(Object.keys(bookmarkState.bookmarks[0]).sort()).toEqual(['createdAt', 'favicon', 'id', 'title', 'updatedAt', 'url']);
    expect('containerId' in bookmarkState.bookmarks[0]).toBe(false);
    expect(bookmarkState.bookmarks[0]).toMatchObject({ title: 'Fixture Whoami', url: whoamiUrl });
    expect(adminId).not.toBe(clientId);

    const admin = (await getWorkspace(shell)).containers.find((item) => item.id === adminId)!;
    await shell.getByTitle(`容器操作 ${admin.name}`).click();
    const trigger = shell.getByRole('menuitem', { name: '收藏夹' });
    await trigger.hover();
    await expect(bookmarkPanel).toBeInViewport({ ratio: 1 });
    expect((await bookmarkPanel.boundingBox())!.x).toBeGreaterThan((await trigger.boundingBox())!.x);
    await bookmarkPanel.getByRole('button', { name: '新增' }).click();
    await bookmarkPanel.getByLabel('收藏标题').fill('Admin link');
    await bookmarkPanel.getByLabel('收藏 URL').fill(whoamiUrl);
    await bookmarkPanel.getByText('创建收藏').click();
    await bookmarkPanel.getByLabel('编辑收藏 Admin link').click();
    await bookmarkPanel.getByLabel('收藏标题').fill('Admin only');
    await bookmarkPanel.getByText('保存收藏').click();
    await expect(bookmarkPanel).toContainText('Admin only');
    expect(await getActiveContainerId(shell)).toBe(clientId);
    await shell.keyboard.press('Escape');
    await shell.getByTitle('打开收藏夹').click();
    await expect(bookmarkPanel).not.toContainText('Admin only');
    await bookmarkPanel.getByText('收藏当前页面').click();
    await expect(bookmarkPanel).toContainText(whoamiUrl);
    await bookmarkPanel.getByText('全局', { exact: true }).click();
    await expect(bookmarkPanel).toContainText('Fixture Whoami');
    await shell.keyboard.press('Escape');

    await triggerDownload(shell, `${fixtureServer.baseUrl}/download/file.txt`);
    const completedDownload = await waitForDownload(shell, (download) => download.filename === downloadFilename && download.state === 'completed');
    expect(completedDownload).toMatchObject({
      containerId: clientId,
      filename: downloadFilename,
      url: `${fixtureServer.baseUrl}/download/file.txt`,
      state: 'completed'
    });
    await expect(shell.getByTitle('下载')).toBeVisible();
    await shell.getByTitle('下载').click();
    const downloadPanel = shell.getByRole('dialog', { name: '下载内容' });
    await expect(downloadPanel).toContainText(downloadFilename);
    await expect(downloadPanel.getByRole('button', { name: `在文件夹中显示 ${downloadFilename}` })).toBeVisible();
    await expect.poll(async () => shell.evaluate((id) => window.multiBrowser.showDownloadInFolder(id), completedDownload.id)).toMatchObject({
      ok: true
    });

    await triggerDownload(shell, `${fixtureServer.baseUrl}/download/slow.txt`);
    const progressingDownload = await waitForDownload(
      shell,
      (download) => download.filename === slowDownloadFilename && download.state === 'progressing'
    );
    await shell.evaluate((id) => window.multiBrowser.cancelDownload(id), progressingDownload.id);
    await waitForDownload(shell, (download) => download.id === progressingDownload.id && download.state === 'cancelled');
    const tabCount = (await getWorkspace(shell)).tabs.length;
    await shell.getByTitle(`容器操作 ${admin.name}`).click();
    await trigger.hover();
    await bookmarkPanel.getByLabel('打开 Admin only').click();
    await expect.poll(() => getActiveContainerId(shell)).toBe(adminId);
    expect((await getWorkspace(shell)).tabs).toHaveLength(tabCount + 1);
  } finally {
    await browser?.close().catch(() => undefined);
    await killProcessTree(appProcess);
    await fixtureServer.close();
    await removeTestUserDataDir(userDataDir);
    rmSync(join(homedir(), 'Downloads', downloadFilename), { force: true });
    rmSync(join(homedir(), 'Downloads', slowDownloadFilename), { force: true });
  }
});

async function navigateActiveTab(shell: Page, browser: Browser, url: string): Promise<Page> {
  await shell.getByRole('textbox', { name: '地址栏' }).fill(url);
  await shell.getByRole('textbox', { name: '地址栏' }).press('Enter');
  return waitForTabPage(browser, url);
}

async function triggerDownload(shell: Page, url: string): Promise<void> {
  await shell.getByRole('textbox', { name: '地址栏' }).fill(url);
  await shell.getByRole('textbox', { name: '地址栏' }).press('Enter');
}

async function waitForDownload(shell: Page, predicate: (download: DownloadItemState) => boolean): Promise<DownloadItemState> {
  return expect
    .poll(async () => {
      const downloads = await shell.evaluate(async () => window.multiBrowser.listDownloads());
      return downloads.find(predicate) ?? null;
    }, { timeout: 15_000 })
    .not.toBeNull()
    .then(async () => {
      const downloads = await shell.evaluate(async () => window.multiBrowser.listDownloads());
      const match = downloads.find(predicate);
      if (!match) {
        throw new Error('Expected matching download after poll');
      }
      return match;
    });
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

async function getActiveContainerId(shell: Page): Promise<string | null> {
  return shell.evaluate(async () => (await window.multiBrowser.stateGet()).activeContainerId);
}

async function getWorkspace(shell: Page): Promise<WorkspaceState> {
  return shell.evaluate(async () => window.multiBrowser.stateGet());
}

async function readWhoami(page: Page): Promise<{ cookieUser: string; localUser: string }> {
  return page.evaluate(() => ({
    cookieUser: document.querySelector('#cookie-user')?.textContent ?? '',
    localUser: document.querySelector('#local-user')?.textContent ?? ''
  }));
}
