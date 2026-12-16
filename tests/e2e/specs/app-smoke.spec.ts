import { chromium, expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { startFixtureServer } from '../fixtures/server';
import { getCompiledAppExePath, getFreePort, killProcessTree, launchCompiledApp, waitForCdp } from '../helpers/launchApp';
import { createTestUserDataDir, removeDirectoryWithRetry, removeTestUserDataDir } from '../helpers/userData';

test('launches the compiled Windows exe with the key Chrome-like UI regions', async () => {
  test.setTimeout(120_000);

  const port = await getFreePort();
  const fixturePort = await getFreePort();
  const userDataDir = createTestUserDataDir();
  const downloadFilename = `multi-browser-fixture-${Date.now()}.txt`;
  const expectedDownloadPath = join(homedir(), 'Downloads', downloadFilename);
  const extensionSourceDir = join(tmpdir(), `multi-browser-extension-${Date.now()}`);
  const zipExtensionSourceDir = join(tmpdir(), `multi-browser-zip-extension-${Date.now()}`);
  const extensionZipPath = join(tmpdir(), `multi-browser-extension-${Date.now()}.zip`);
  mkdirSync(userDataDir, { recursive: true });
  createFixtureExtension(extensionSourceDir);
  createFixtureExtension(zipExtensionSourceDir, 'Fixture Zip Helper');
  writeZipFromDirectory(zipExtensionSourceDir, extensionZipPath);
  const exe = getCompiledAppExePath();
  const fixtureServer = await startFixtureServer({ port: fixturePort, downloadFilename });
  let appProcess = launchCompiledApp({
    exePath: exe,
    cdpPort: port,
    userDataDir,
    fixtureBaseUrl: fixtureServer.baseUrl,
    fixtureExtensionZip: extensionZipPath
  });
  let browser: Awaited<ReturnType<typeof chromium.connectOverCDP>> | null = null;

  try {
    await waitForCdp(port, appProcess);
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
    const page = await waitForRendererPage(browser);

    await expect(page.getByText('Multi Browser')).toBeVisible();
    await expect(page.locator('.sidebar')).toBeVisible();
    await expect(page.locator('.sidebarHeader')).toHaveCount(0);
    await expect(page.getByTitle('收起侧栏')).toHaveCount(0);
    await expect(page.getByTitle('展开侧栏')).toHaveCount(0);
    await expect(page.getByText('新建分组')).toBeVisible();
    await expect(page.getByRole('button', { name: '新建容器', exact: true })).toHaveCount(0);
    await expect(page.getByText('网络：跟随系统/TUN')).toBeVisible();
    await expect(page.getByTitle('刷新全部容器的全部 tab')).toBeVisible();
    await waitForTabTarget(port, 'https://www.baidu.com');
    await expect(page.locator('.mockPage')).toHaveCount(0);
    await expect(page.getByText('Admin Panel')).toHaveCount(0);
    await expect
      .poll(async () => page.evaluate(async () => window.multiBrowser.testGetStateSnapshot?.().then((state) => state?.viewBounds?.width ?? 0)))
      .toBeGreaterThan(0);
    await expectWebContentsToFillContentStage(page);
    const testSnapshot = await page.evaluate(async () => window.multiBrowser.testGetStateSnapshot?.());
    expect(testSnapshot).toMatchObject({
      activeContainerId: 'c_admin',
      groups: [{ id: 'g_work', name: '工作账号' }],
      containers: [{ id: 'c_admin', partition: 'persist:c_admin' }]
    });
    const serializedTestSnapshot = JSON.stringify(testSnapshot);
    expect(serializedTestSnapshot).not.toContain('cookieValue');
    expect(serializedTestSnapshot).not.toContain('localStorage');
    expect(serializedTestSnapshot).not.toContain('IndexedDB');
    expect(serializedTestSnapshot).not.toContain('vault');
    expect(serializedTestSnapshot).not.toContain('password');

    await expect(page.locator('.sidebar')).toHaveCSS('width', '292px');
    const sidebarHandle = page.getByLabel('调整侧栏宽度');
    const handleBox = await sidebarHandle.boundingBox();
    if (!handleBox) {
      throw new Error('Sidebar resize handle is not visible');
    }
    await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + 80);
    await page.mouse.down();
    await page.mouse.move(handleBox.x + handleBox.width / 2 + 48, handleBox.y + 80);
    await page.mouse.up();
    await expect(page.locator('.sidebar')).toHaveCSS('width', '340px');

    const sidebarSearch = page.getByPlaceholder(/搜索容器/);
    await page.keyboard.press('ControlOrMeta+F');
    await expect(sidebarSearch).toBeFocused();
    const workGroup = page.locator('.containerGroup').filter({ hasText: '工作账号' });
    await sidebarSearch.fill('not-found');
    await expect(workGroup.locator('.containerRow').filter({ hasText: 'Admin' })).toHaveCount(0);
    await sidebarSearch.fill('');
    await expect(workGroup.locator('.containerRow').filter({ hasText: 'Admin' })).toBeVisible();
    await workGroup.getByTitle('重命名容器 Admin').click();
    await page.getByLabel('容器名称').fill('Admin Renamed');
    await page.getByLabel('容器名称').press('Enter');
    await expect(workGroup.locator('.containerRow').filter({ hasText: 'Admin Renamed' })).toBeVisible();
    await expect(page.locator('.containerPill')).toContainText('Admin Renamed');
    await workGroup.getByTitle('折叠分组 工作账号').click();
    await expect(workGroup.locator('.containerRow').filter({ hasText: 'Admin Renamed' })).toHaveCount(0);

    const topTabs = page.locator('.topTab');
    await expect(topTabs).toHaveCount(1);
    await page.getByTitle('新建标签页').click();
    await expect(topTabs).toHaveCount(2);
    await expect(topTabs.nth(1)).toContainText('百度');
    const bookmarkUrl = `http://127.0.0.1:${fixturePort}/title?name=Bookmark`;
    await page.getByLabel('地址栏').fill(bookmarkUrl);
    await page.getByLabel('地址栏').press('Enter');
    await expect(topTabs.nth(1)).toContainText('Bookmark');
    await page.getByTitle('打开收藏夹').click();
    await page.locator('.bookmarkScope').getByText('全局').click();
    await page.getByRole('button', { name: '收藏当前页面' }).click();
    await expect(page.locator('.bookmarkPanel')).toContainText(bookmarkUrl);
    await page.getByTitle('打开收藏夹').click();
    await topTabs.nth(0).click();
    await expect(page.getByLabel('地址栏')).toHaveValue(/https:\/\/www\.baidu\.com\/?/);
    await topTabs.nth(1).getByTitle('关闭标签页').click();
    await expect(topTabs).toHaveCount(1);

    await page.getByTitle('下载').click();
    const downloadPanel = page.getByRole('dialog', { name: '下载内容' });
    await expect(downloadPanel).toBeVisible();
    await expect(downloadPanel).toContainText('暂无下载');
    await page.getByTitle('下载').click();
    await page.getByLabel('地址栏').fill(`http://127.0.0.1:${fixturePort}/download/file.txt`);
    await page.getByLabel('地址栏').press('Enter');
    await page.getByTitle('下载').click();
    await expect(downloadPanel).toContainText(downloadFilename, { timeout: 10_000 });
    await expect(downloadPanel).toContainText('已完成');
    await expect(downloadPanel.getByRole('button', { name: `在文件夹中显示 ${downloadFilename}` })).toBeVisible();
    await page.getByTitle('下载').click();
    await expect(downloadPanel).toHaveCount(0);

    await page.getByTitle('更多').click();
    const moreMenu = page.getByRole('menu', { name: '更多菜单' });
    await expect(moreMenu).toBeVisible();
    await expect(moreMenu.getByRole('menuitem', { name: /扩展程序/ })).toBeVisible();
    await expect(moreMenu.getByRole('menuitem', { name: /开发者工具/ })).toBeVisible();
    await moreMenu.getByRole('menuitem', { name: /新建标签页/ }).click();
    await expect(topTabs).toHaveCount(2);
    await topTabs.nth(1).getByTitle('关闭标签页').click();
    await expect(topTabs).toHaveCount(1);
    await page.getByTitle('更多').click();
    await moreMenu.getByRole('menuitem', { name: /全局刷新全部标签/ }).click();
    await expect(page.getByRole('dialog', { name: '刷新全部标签' })).toBeVisible();
    await page.getByRole('button', { name: '取消' }).click();

    await page.getByTitle('扩展程序').click();
    await expect(page.locator('.contentStage')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await page.getByRole('menu', { name: '扩展程序菜单' }).getByRole('menuitem', { name: '管理扩展程序' }).click();
    const extensionPage = page.getByRole('region', { name: '扩展程序' });
    await expect(extensionPage).toBeVisible();
    await expectShellOverlayActive(page);
    await expect(page.getByLabel('地址栏')).toHaveValue('mb://extensions');
    await expect(extensionPage.getByRole('button', { name: '加载未打包的扩展程序' })).toBeVisible();
    await expect(extensionPage).toContainText('暂无扩展');
    await extensionPage.getByRole('button', { name: '导入 zip 扩展' }).click();
    await expect(extensionPage).toContainText('Fixture Zip Helper');
    const zipExtensionCard = extensionPage.locator('article').filter({ hasText: 'Fixture Zip Helper' });
    await zipExtensionCard.getByRole('button', { name: '详情 Fixture Zip Helper' }).click();
    const zipExtensionDetails = page.getByRole('dialog', { name: '扩展详情' });
    await expectShellOverlayActive(page);
    await expect(zipExtensionDetails).toContainText('来源');
    await expect(zipExtensionDetails).toContainText('zip');
    await zipExtensionDetails.getByRole('button', { name: '关闭' }).click();
    await zipExtensionCard.getByRole('button', { name: '移除 Fixture Zip Helper' }).click();
    await expect(extensionPage).toContainText('暂无扩展');
    await page.evaluate(async (path) => {
      await window.multiBrowser.installUnpackedExtension({ path });
    }, extensionSourceDir);
    await expect(extensionPage).toContainText('Fixture Password Helper');
    await expect(extensionPage).toContainText('1.0.0');
    const fixtureExtensionCard = extensionPage.locator('article').filter({ hasText: 'Fixture Password Helper' });
    await fixtureExtensionCard.getByRole('button', { name: '详情 Fixture Password Helper' }).click();
    const extensionDetails = page.getByRole('dialog', { name: '扩展详情' });
    await expect(extensionDetails).toBeVisible();
    await expectShellOverlayActive(page);
    await expect(extensionDetails).toContainText('Fixture Password Helper');
    await expect(extensionDetails).toContainText('Manifest V3');
    await expect(extensionDetails).toContainText('storage');
    await expect(extensionDetails).toContainText('<all_urls>');
    await expect(extensionDetails).toContainText('popup.html');
    await expect(extensionDetails).toContainText(userDataDir);
    await expect(extensionDetails).toContainText('unknown');
    await extensionDetails.getByRole('button', { name: '关闭' }).click();
    await expect(extensionDetails).toHaveCount(0);
    await extensionPage.getByRole('button', { name: '更新' }).click();
    await expect(page.locator('.operationToast')).toContainText('已更新扩展：Fixture Password Helper');
    await expect(page.getByTitle('Fixture Password Helper')).toBeVisible();
    await page.getByTitle('Fixture Password Helper').click();
    const extensionPopup = await waitForExtensionPopupPage(browser, 'Fixture Password Helper Popup');
    await expect(extensionPopup.getByText('Fixture Password Helper Popup')).toBeVisible();
    await extensionPopup.close();
    await extensionPage.getByPlaceholder('搜索扩展程序').fill('password');
    await expect(extensionPage).toContainText('Fixture Password Helper');
    await extensionPage.getByPlaceholder('搜索扩展程序').fill('missing');
    await expect(extensionPage).toContainText('未找到扩展');
    await extensionPage.getByPlaceholder('搜索扩展程序').fill('');
    await extensionPage.getByRole('button', { name: '停用 Fixture Password Helper' }).click();
    await expect(extensionPage.getByRole('button', { name: '启用 Fixture Password Helper' })).toBeVisible();
    await extensionPage.getByRole('button', { name: '取消固定 Fixture Password Helper' }).click();
    await expect(extensionPage.getByRole('button', { name: '固定 Fixture Password Helper' })).toBeVisible();
    await extensionPage.getByRole('button', { name: '移除 Fixture Password Helper' }).click();
    await expect(extensionPage).toContainText('暂无扩展');
    await page.getByRole('button', { name: '返回浏览器' }).click();
    await expect(extensionPage).toHaveCount(0);

    await expect(page.locator('.frameBadge')).toHaveCount(0);
    await page.getByRole('button', { name: /1080p · 1920x1080/ }).click();
    const viewportMenu = page.getByRole('menu', { name: '视口尺寸预设' });
    await expect(viewportMenu).toBeVisible();
    await viewportMenu.getByRole('menuitem', { name: /2K/ }).click();
    await expect(viewportMenu).toHaveCount(0);
    await expect(page.getByRole('button', { name: /2K · 2560x1440/ })).toBeVisible();
    await expect(page.locator('.frameBadge')).toHaveCount(0);
    await expect(page.locator('.statusBar')).toContainText('尺寸：2K (2560x1440)');
    const viewportModeSelect = page.getByRole('combobox', { name: /视口显示模式/ });
    await expect(viewportModeSelect).toHaveAttribute('data-value', 'fixed');

    await expect(page.getByRole('textbox', { name: '视口宽度' })).toHaveCount(0);
    await expect(page.getByRole('textbox', { name: '视口高度' })).toHaveCount(0);
    await page.evaluate(async () => {
      await window.multiBrowser.updateActiveViewport({ presetId: 'custom', width: 1366, height: 768 });
    });
    await expect(page.getByRole('button', { name: /Custom · 1366x768/ })).toBeVisible();
    await expect(page.locator('.frameBadge')).toHaveCount(0);
    await expect(page.locator('.statusBar')).toContainText('尺寸：Custom (1366x768)');

    await page.getByRole('combobox', { name: '视口缩放' }).click();
    await page.getByRole('option', { name: '125%', exact: true }).click();
    await expect(page.getByRole('combobox', { name: '视口缩放' })).toHaveAttribute('data-value', '1.25');
    await expect(page.locator('.frameBadge')).toHaveCount(0);
    await expect(page.getByTitle('旋转')).toHaveCount(0);

    await viewportModeSelect.click();
    await page.getByRole('option', { name: '填满', exact: true }).click();
    await expect(viewportModeSelect).toHaveAttribute('data-value', 'fit');
    await expect(page.locator('.statusBar')).toContainText('填满');
    await viewportModeSelect.click();
    await page.getByRole('option', { name: '固定', exact: true }).click();
    await expect(viewportModeSelect).toHaveAttribute('data-value', 'fixed');
    await expect(page.locator('.statusBar')).toContainText('固定');

    await page.getByRole('button', { name: '新建分组' }).click();
    await expect(page.getByRole('dialog', { name: '新建分组' })).toBeVisible();
    await page.getByPlaceholder('分组名称').fill('客户环境 Renamed');
    await page.getByRole('button', { name: '创建', exact: true }).click();
    const renamedCreatedGroup = page.locator('.containerGroup').filter({ hasText: '客户环境 Renamed' });
    await expect(renamedCreatedGroup).toBeVisible();

    await renamedCreatedGroup.getByTitle('在此分组新建容器').click();
    const createContainerDialog = page.getByRole('dialog', { name: '新建容器' });
    await expect(createContainerDialog).toBeVisible();
    await page.getByLabel('新容器名称').fill('Client QA');
    await expect(createContainerDialog.locator('.groupChoice')).toHaveCount(0);
    await expect(createContainerDialog).toContainText('所属分组');
    await expect(createContainerDialog).toContainText('客户环境 Renamed');
    await page.getByRole('button', { name: '创建容器' }).click();
    await expect(renamedCreatedGroup.locator('.containerRow').filter({ hasText: 'Client QA' })).toBeVisible();
    await expect(page.locator('.containerPill')).toContainText('Client QA');
    await page.getByTitle('打开收藏夹').click();
    await page.locator('.bookmarkScope').getByText('全局').click();
    await expect(page.locator('.bookmarkPanel')).toContainText(bookmarkUrl);
    await page.getByRole('button', { name: /打开 Bookmark/ }).click();
    await expect(page.getByLabel('地址栏')).toHaveValue(bookmarkUrl);

    const createdContainerRow = renamedCreatedGroup.locator('.containerRow').filter({ hasText: 'Client QA' });
    await createdContainerRow.getByTitle('容器操作 Client QA').click();
    await page.getByRole('menuitem', { name: '清空容器数据' }).click();
    await expect(page.getByRole('dialog', { name: '清空容器数据' })).toBeVisible();
    await page.getByRole('button', { name: '取消' }).click();
    await expect(createdContainerRow).toBeVisible();

    await createdContainerRow.getByTitle('容器操作 Client QA').click();
    await page.getByRole('menuitem', { name: '清空容器数据' }).click();
    await page.getByRole('button', { name: '确认清空' }).click();
    await expect(page.locator('.operationToast')).toContainText('已清空容器数据：Client QA');
    await expect(createdContainerRow).toBeVisible();

    await createdContainerRow.getByTitle('容器操作 Client QA').click();
    await page.getByRole('menuitem', { name: '删除容器' }).click();
    await expect(page.getByRole('dialog', { name: '删除容器' })).toBeVisible();
    await page.getByRole('button', { name: '取消' }).click();
    await expect(createdContainerRow).toBeVisible();

    await createdContainerRow.getByTitle('容器操作 Client QA').click();
    await page.getByRole('menuitem', { name: '删除容器' }).click();
    await page.getByRole('button', { name: '确认删除' }).click();
    await expect(page.locator('.operationToast')).toContainText('已删除容器：Client QA');
    await expect(createdContainerRow).toHaveCount(0);
    await expect(page.locator('.containerPill')).toContainText('Admin Renamed');

    await page.getByTitle('刷新全部容器的全部 tab').click();
    await expect(page.getByRole('dialog', { name: '刷新全部标签' })).toBeVisible();
    await page.getByRole('button', { name: '取消' }).click();
    await expect(page.getByRole('dialog', { name: '刷新全部标签' })).toHaveCount(0);
    await page.getByTitle('刷新全部容器的全部 tab').click();
    await page.getByRole('button', { name: '开始刷新' }).click();
    const refreshDialog = page.getByRole('dialog', { name: '刷新全部标签' });
    await expect(page.locator('.refreshToast')).toContainText('已刷新 1/1');
    await expect(refreshDialog).toContainText('刷新完成');
    await refreshDialog.getByRole('button', { name: '关闭' }).click();
    await expect(refreshDialog).toHaveCount(0);

    await page.getByTitle('右侧 DevTools').click();
    await expect(page.getByTitle('右侧 DevTools')).toHaveAttribute('aria-pressed', 'true');
    await waitForDevToolsTarget(port);
    await page.getByTitle('底部 DevTools').click();
    await expect(page.getByTitle('底部 DevTools')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('button', { name: 'F12' })).toHaveCount(0);
    await page.keyboard.press('F12');
    await expect(page.getByTitle('底部 DevTools')).toHaveAttribute('aria-pressed', 'false');
    await expect(page.getByTitle('右侧 DevTools')).toHaveAttribute('aria-pressed', 'false');

    await page.getByLabel('地址栏').fill(`http://127.0.0.1:${fixturePort}/redirect-title?name=Admin`);
    await page.getByLabel('地址栏').press('Enter');
    const finalFixtureUrl = `http://127.0.0.1:${fixturePort}/title?name=Admin`;
    await waitForActiveTabUrl(page, finalFixtureUrl);
    await expect(page.getByLabel('地址栏')).toHaveValue(finalFixtureUrl);
    await expect.poll(() => hasUrlHistory(page, finalFixtureUrl)).toBe(true);
    await expect(topTabs.nth(0)).toContainText('Admin Workspace');

    await page.getByLabel('地址栏').fill('example.com');
    await page.getByLabel('地址栏').press('Enter');
    await waitForTabTarget(port, 'https://example.com');

    await page.getByLabel('地址栏').fill('title?name=Admin');
    const addressSuggestions = page.getByRole('listbox', { name: '地址栏历史联想' });
    await expect(addressSuggestions).toBeVisible();
    await expectShellOverlayActive(page);
    await expect(addressSuggestions).toContainText(finalFixtureUrl);
    await addressSuggestions.getByRole('option', { name: new RegExp(`打开历史记录 .*${fixturePort}.*Admin`) }).click();
    await waitForActiveTabUrl(page, finalFixtureUrl);
    await expect(page.getByLabel('地址栏')).toHaveValue(finalFixtureUrl);
    await page.getByTitle('底部 DevTools').click();
    await expect(page.getByTitle('底部 DevTools')).toHaveAttribute('aria-pressed', 'true');

    await browser.close();
    browser = null;
    await killProcessTree(appProcess);

    const restartPort = await getFreePort();
    appProcess = launchCompiledApp({
      exePath: exe,
      cdpPort: restartPort,
      userDataDir,
      fixtureBaseUrl: fixtureServer.baseUrl,
      fixtureExtensionZip: extensionZipPath
    });
    await waitForCdp(restartPort, appProcess);
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${restartPort}`);
    const restartedPage = await waitForRendererPage(browser);
    await expect(restartedPage.locator('.sidebar')).toHaveCSS('width', '340px');
    await expect(restartedPage.locator('.rail')).toHaveCount(0);
    await expect(restartedPage.getByTitle('收起侧栏')).toHaveCount(0);
    await expect(restartedPage.getByTitle('展开侧栏')).toHaveCount(0);
    const restartedWorkGroup = restartedPage.locator('.containerGroup').filter({ hasText: '工作账号' });
    await expect(restartedWorkGroup.locator('.containerRow').filter({ hasText: 'Admin Renamed' })).toHaveCount(0);
    await expect(restartedWorkGroup.getByTitle('展开分组 工作账号')).toBeVisible();
    await restartedWorkGroup.getByTitle('展开分组 工作账号').click();
    await expect(restartedWorkGroup.locator('.containerRow').filter({ hasText: 'Admin Renamed' })).toBeVisible();
    await expect(restartedPage.locator('.containerGroup').filter({ hasText: '客户环境 Renamed' })).toBeVisible();
    await expect(restartedPage.locator('.frameBadge')).toHaveCount(0);
    await expect(restartedPage.locator('.statusBar')).toContainText('尺寸：Custom (1366x768)');
    await expect(restartedPage.getByTitle('底部 DevTools')).toHaveAttribute('aria-pressed', 'true');
    await expect(restartedPage.getByText('Multi Browser')).toBeVisible();

    await browser.close();
    browser = null;
  } finally {
    await browser?.close().catch(() => undefined);
    await killProcessTree(appProcess);
    await fixtureServer.close();
    await removeTestUserDataDir(userDataDir);
    await removeDirectoryWithRetry(extensionSourceDir);
    await removeDirectoryWithRetry(zipExtensionSourceDir);
    rmSync(extensionZipPath, { force: true });
    rmSync(expectedDownloadPath, { force: true });
  }
});

async function expectWebContentsToFillContentStage(page: Page): Promise<void> {
  await expect
    .poll(
      async () =>
        page.evaluate(async () => {
          const stage = document.querySelector('.contentStage');
          const host = document.querySelector('[data-testid="webcontents-host"]');
          const state = await window.multiBrowser.testGetStateSnapshot?.();
          if (!stage || !host || !state?.viewBounds) {
            return false;
          }

          const stageRect = stage.getBoundingClientRect();
          const hostRect = host.getBoundingClientRect();
          const viewBounds = state.viewBounds;
          const tolerance = 1;
          const viewRight = viewBounds.x + viewBounds.width;
          const stageRight = stageRect.x + stageRect.width;

          return (
            Math.abs(hostRect.x - stageRect.x) <= tolerance &&
            Math.abs(hostRect.y - stageRect.y) <= tolerance &&
            Math.abs(hostRect.x + hostRect.width - stageRight) <= tolerance &&
            Math.abs(viewBounds.x - stageRect.x) <= tolerance &&
            Math.abs(viewBounds.y - stageRect.y) <= tolerance &&
            Math.abs(viewRight - stageRight) <= tolerance
          );
        }),
      { message: 'active WebContentsView should fill the content stage without top/left/right gaps' }
    )
    .toBe(true);
}

async function expectShellOverlayActive(page: Page): Promise<void> {
  await expect(page.locator('.appShell.hasFloatingUi')).toBeVisible();
}

async function hasUrlHistory(page: Page, url: string): Promise<boolean> {
  return page.evaluate(async (expectedUrl) => {
    const state = await window.multiBrowser.testGetStateSnapshot?.();
    return state?.urlHistory.some((entry) => entry.url === expectedUrl) ?? false;
  }, url);
}

async function waitForActiveTabUrl(page: Page, url: string): Promise<void> {
  await expect
    .poll(async () =>
      page.evaluate(async () => {
        const state = await window.multiBrowser.testGetStateSnapshot?.();
        if (!state?.activeContainerId) {
          return null;
        }
        const activeTabId = state.activeTabByContainer[state.activeContainerId];
        return state.tabs.find((tab) => tab.id === activeTabId)?.url ?? null;
      })
    )
    .toBe(url);
}

function createFixtureExtension(root: string, name = 'Fixture Password Helper'): void {
  mkdirSync(root, { recursive: true });
  writeFileSync(
    join(root, 'manifest.json'),
    JSON.stringify(
      {
        manifest_version: 3,
        name,
        version: '1.0.0',
        description: 'Fixture extension for Multi Browser E2E.',
        permissions: ['storage'],
        host_permissions: ['<all_urls>'],
        action: {
          default_title: name,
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
  writeFileSync(join(root, 'popup.html'), `<!doctype html><html><body>${name} Popup</body></html>`);
}

function writeZipFromDirectory(sourceDir: string, zipPath: string): void {
  const entries = collectFiles(sourceDir).map((absolutePath) => {
    const name = relative(sourceDir, absolutePath).replace(/\\/g, '/');
    const data = readFileSync(absolutePath);
    return { name, data, crc: crc32(data) };
  });
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuffer = Buffer.from(entry.name);
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0, 6);
    localHeader.writeUInt16LE(0, 8);
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0, 12);
    localHeader.writeUInt32LE(entry.crc, 14);
    localHeader.writeUInt32LE(entry.data.length, 18);
    localHeader.writeUInt32LE(entry.data.length, 22);
    localHeader.writeUInt16LE(nameBuffer.length, 26);
    localHeader.writeUInt16LE(0, 28);
    localParts.push(localHeader, nameBuffer, entry.data);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0, 8);
    centralHeader.writeUInt16LE(0, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0, 14);
    centralHeader.writeUInt32LE(entry.crc, 16);
    centralHeader.writeUInt32LE(entry.data.length, 20);
    centralHeader.writeUInt32LE(entry.data.length, 24);
    centralHeader.writeUInt16LE(nameBuffer.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);
    centralParts.push(centralHeader, nameBuffer);

    offset += localHeader.length + nameBuffer.length + entry.data.length;
  }

  const centralDirectory = Buffer.concat(centralParts);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralDirectory.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);

  writeFileSync(zipPath, Buffer.concat([...localParts, centralDirectory, end]));
}

function collectFiles(root: string): string[] {
  return readdirSync(root).flatMap((name) => {
    const absolutePath = join(root, name);
    const stat = statSync(absolutePath);
    if (stat.isDirectory()) {
      return collectFiles(absolutePath);
    }
    return [absolutePath];
  });
}

function crc32(buffer: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

async function waitForRendererPage(browser: Awaited<ReturnType<typeof chromium.connectOverCDP>>) {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    for (const context of browser.contexts()) {
      for (const page of context.pages()) {
        if (page.url().startsWith('devtools://')) {
          continue;
        }
        await page.waitForLoadState('domcontentloaded').catch(() => undefined);
        const isShell = await page.evaluate(() => Boolean((window as typeof window & { multiBrowser?: unknown }).multiBrowser)).catch(() => false);
        if (isShell) {
          return page;
        }
      }
    }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 250));
  }
  throw new Error('Timed out waiting for renderer page from compiled app');
}

async function waitForTabTarget(port: number, expectedUrlPrefix: string): Promise<void> {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    const response = await fetch(`http://127.0.0.1:${port}/json/list`);
    const targets = (await response.json()) as Array<{ type: string; url: string }>;
    if (targets.some((target) => target.type === 'page' && target.url.startsWith(expectedUrlPrefix))) {
      return;
    }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 250));
  }
  throw new Error(`Timed out waiting for tab target: ${expectedUrlPrefix}`);
}

async function waitForDevToolsTarget(port: number): Promise<void> {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    const response = await fetch(`http://127.0.0.1:${port}/json/list`);
    const targets = (await response.json()) as Array<{ type: string; url: string }>;
    if (targets.some((target) => target.url.startsWith('devtools://'))) {
      return;
    }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 250));
  }
  throw new Error('Timed out waiting for Chromium DevTools target');
}

async function waitForExtensionPopupPage(
  browser: Awaited<ReturnType<typeof chromium.connectOverCDP>>,
  expectedText: string
) {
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
