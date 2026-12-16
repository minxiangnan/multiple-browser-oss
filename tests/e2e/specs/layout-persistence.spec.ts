import { chromium, expect, test } from '@playwright/test';
import type { Browser, Page } from '@playwright/test';
import type { ViewportConfig } from '../../../src/shared/types';
import { getCompiledAppExePath, getFreePort, killProcessTree, launchCompiledApp, waitForCdp } from '../helpers/launchApp';
import { createTestUserDataDir, removeTestUserDataDir } from '../helpers/userData';

test('persists sidebar width and dragged viewport size while keeping web contents aligned', async () => {
  const userDataDir = createTestUserDataDir('multi-browser-layout-persistence');
  const exePath = getCompiledAppExePath();
  let cdpPort = await getFreePort();
  let appProcess = launchCompiledApp({ exePath, cdpPort, userDataDir });
  let browser: Browser | null = null;

  try {
    await waitForCdp(cdpPort, appProcess);
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`);
    const shell = await waitForRendererPage(browser);
    await expect(shell.getByText('Multi Browser')).toBeVisible();
    await expectFitWebContentsToFillContentStage(shell);

    await expect(shell.locator('.sidebar')).toHaveCSS('width', '292px');
    await dragBy(shell.getByLabel('调整侧栏宽度'), shell, 44, 0);
    await expect(shell.locator('.sidebar')).toHaveCSS('width', '336px');

    await expect(shell.locator('.frameBadge')).toHaveCount(0);
    await dragBy(shell.getByLabel('拖动调整视口尺寸'), shell, 120, 80);
    await expect
      .poll(async () => getActiveViewport(shell))
      .toMatchObject({ presetId: 'custom', width: 2040, height: 1160, fitToWindow: false });
    await expect(shell.locator('.frameBadge')).toHaveCount(0);
    await expectHostToMatchNativeViewBounds(shell);

    await browser.close();
    browser = null;
    await killProcessTree(appProcess);

    cdpPort = await getFreePort();
    appProcess = launchCompiledApp({ exePath, cdpPort, userDataDir });
    await waitForCdp(cdpPort, appProcess);
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`);
    const restartedShell = await waitForRendererPage(browser);

    await expect(restartedShell.locator('.sidebar')).toHaveCSS('width', '336px');
    await expect
      .poll(async () => getActiveViewport(restartedShell))
      .toMatchObject({ presetId: 'custom', width: 2040, height: 1160, fitToWindow: false });
    await expect(restartedShell.locator('.frameBadge')).toHaveCount(0);
    await expectHostToMatchNativeViewBounds(restartedShell);
  } finally {
    await browser?.close().catch(() => undefined);
    await killProcessTree(appProcess);
    await removeTestUserDataDir(userDataDir);
  }
});

test('keeps the full sidebar visible and ignores legacy collapsed rail state', async () => {
  const userDataDir = createTestUserDataDir('multi-browser-sidebar-always-visible');
  const exePath = getCompiledAppExePath();
  let cdpPort = await getFreePort();
  let appProcess = launchCompiledApp({ exePath, cdpPort, userDataDir });
  let browser: Browser | null = null;

  try {
    await waitForCdp(cdpPort, appProcess);
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`);
    const shell = await waitForRendererPage(browser);
    await expect(shell.getByText('Multi Browser')).toBeVisible();
    await shell.evaluate(async () => {
      await window.multiBrowser.createContainer({ groupId: 'g_work', name: 'Rail Tester', color: '#ff6a00' });
      await window.multiBrowser.updateUiPreferences({ sidebarCollapsed: true });
    });
    await expect(shell.locator('.containerPill')).toContainText('Rail Tester');

    const initialStageWidth = await getContentStageWidth(shell);
    const initialViewWidth = await getNativeViewWidth(shell);
    await expect(shell.locator('.sidebar')).toHaveCSS('width', '292px');
    await expect(shell.locator('.rail')).toHaveCount(0);
    await expect(shell.getByTitle('收起侧栏')).toHaveCount(0);
    await expect(shell.getByTitle('展开侧栏')).toHaveCount(0);
    await expectSidebarPreference(shell, false);
    await expect
      .poll(async () => getContentStageWidth(shell))
      .toBe(initialStageWidth);
    await expect
      .poll(async () => getNativeViewWidth(shell))
      .toBe(initialViewWidth);

    await activateContainer(shell, 'c_admin');
    await expect(shell.locator('.containerPill')).toContainText('Admin');
    await expect
      .poll(async () => getActiveContainerId(shell))
      .toBe('c_admin');

    await browser.close();
    browser = null;
    await killProcessTree(appProcess);

    cdpPort = await getFreePort();
    appProcess = launchCompiledApp({ exePath, cdpPort, userDataDir });
    await waitForCdp(cdpPort, appProcess);
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`);
    const restartedShell = await waitForRendererPage(browser);

    await expect(restartedShell.locator('.rail')).toHaveCount(0);
    await expect(restartedShell.locator('.sidebar')).toHaveCSS('width', '292px');
    await expect(restartedShell.getByTitle('收起侧栏')).toHaveCount(0);
    await expect(restartedShell.getByTitle('展开侧栏')).toHaveCount(0);
    await expectSidebarPreference(restartedShell, false);
    await expect(restartedShell.locator('.containerPill')).toContainText('Admin');
  } finally {
    await browser?.close().catch(() => undefined);
    await killProcessTree(appProcess);
    await removeTestUserDataDir(userDataDir);
  }
});

test('keeps the bottom status bar compact while showing workspace summary', async () => {
  const userDataDir = createTestUserDataDir('multi-browser-status-bar');
  const exePath = getCompiledAppExePath();
  const cdpPort = await getFreePort();
  const appProcess = launchCompiledApp({ exePath, cdpPort, userDataDir });
  let browser: Browser | null = null;

  try {
    await waitForCdp(cdpPort, appProcess);
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`);
    const shell = await waitForRendererPage(browser);
    await expect(shell.getByText('Multi Browser')).toBeVisible();

    const statusBar = shell.locator('.statusBar');
    await expect(statusBar).toBeVisible();
    await expect(statusBar).toContainText('分组：工作账号');
    await expect(statusBar).toContainText('容器：Admin');
    await expect(statusBar).toContainText('网络：跟随系统/TUN');
    await expect(statusBar).toContainText('尺寸：1080p (1920x1080)');
    await expect(statusBar.locator('.saved')).toHaveText(/配置已保存\(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\)/);
    await expect(statusBar.locator('.globalRefresh')).toBeVisible();

    const refreshPlacement = await statusBar.evaluate((element) => {
      const saved = element.querySelector('.saved');
      const refresh = element.querySelector('.globalRefresh');
      if (!saved || !refresh) {
        return null;
      }
      const statusRect = element.getBoundingClientRect();
      const savedRect = saved.getBoundingClientRect();
      const refreshRect = refresh.getBoundingClientRect();
      return {
        refreshRight: refreshRect.right,
        refreshLeft: refreshRect.left,
        savedRight: savedRect.right,
        statusRight: statusRect.right
      };
    });
    expect(refreshPlacement).not.toBeNull();
    expect(refreshPlacement!.refreshLeft).toBeGreaterThanOrEqual(refreshPlacement!.savedRight);
    expect(refreshPlacement!.refreshRight).toBeLessThanOrEqual(refreshPlacement!.statusRight);

    const statusHeight = await statusBar.evaluate((element) => element.getBoundingClientRect().height);
    expect(statusHeight).toBeGreaterThanOrEqual(22);
    expect(statusHeight).toBeLessThanOrEqual(26);
    await expectFitWebContentsToFillContentStage(shell);
  } finally {
    await browser?.close().catch(() => undefined);
    await killProcessTree(appProcess);
    await removeTestUserDataDir(userDataDir);
  }
});

async function dragBy(locator: ReturnType<Page['getByLabel']>, page: Page, deltaX: number, deltaY: number): Promise<void> {
  await expect(locator).toBeVisible();
  const box = await locator.boundingBox();
  if (!box) {
    throw new Error('Drag handle is not visible');
  }
  const startX = box.x + box.width / 2;
  const startY = box.y + box.height / 2;
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(startX + deltaX, startY + deltaY, { steps: 6 });
  await page.mouse.up();
}

async function getActiveViewport(shell: Page): Promise<ViewportConfig | null> {
  return shell.evaluate(async () => {
    const state = await window.multiBrowser.testGetStateSnapshot?.();
    if (!state?.activeContainerId) {
      return null;
    }
    return state.containers.find((container) => container.id === state.activeContainerId)?.viewport ?? null;
  });
}

async function getActiveContainerId(shell: Page): Promise<string | null> {
  return shell.evaluate(async () => (await window.multiBrowser.testGetStateSnapshot?.())?.activeContainerId ?? null);
}

async function activateContainer(shell: Page, containerId: string): Promise<void> {
  await shell.evaluate(async (id) => window.multiBrowser.activateContainer(id), containerId);
}

async function expectSidebarPreference(shell: Page, expected: boolean): Promise<void> {
  await expect
    .poll(async () => shell.evaluate(async () => (await window.multiBrowser.testGetStateSnapshot?.())?.ui.sidebarCollapsed ?? null))
    .toBe(expected);
}

async function getContentStageWidth(shell: Page): Promise<number> {
  return shell.evaluate(() => document.querySelector('.contentStage')?.getBoundingClientRect().width ?? 0);
}

async function getNativeViewWidth(shell: Page): Promise<number> {
  return shell.evaluate(async () => (await window.multiBrowser.testGetStateSnapshot?.())?.viewBounds?.width ?? 0);
}

async function expectFitWebContentsToFillContentStage(shell: Page): Promise<void> {
  await expect
    .poll(
      async () =>
        shell.evaluate(async () => {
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

          return (
            Math.abs(hostRect.x - stageRect.x) <= tolerance &&
            Math.abs(hostRect.y - stageRect.y) <= tolerance &&
            Math.abs(hostRect.x + hostRect.width - (stageRect.x + stageRect.width)) <= tolerance &&
            Math.abs(viewBounds.x - stageRect.x) <= tolerance &&
            Math.abs(viewBounds.y - stageRect.y) <= tolerance &&
            Math.abs(viewBounds.x + viewBounds.width - (stageRect.x + stageRect.width)) <= tolerance
          );
        }),
      { message: 'fit viewport should fill the content stage without top/left/right gaps' }
    )
    .toBe(true);
}

async function expectHostToMatchNativeViewBounds(shell: Page): Promise<void> {
  await expect
    .poll(
      async () =>
        shell.evaluate(async () => {
          const host = document.querySelector('[data-testid="webcontents-host"]');
          const state = await window.multiBrowser.testGetStateSnapshot?.();
          if (!host || !state?.viewBounds) {
            return false;
          }

          const hostRect = host.getBoundingClientRect();
          const viewBounds = state.viewBounds;
          const tolerance = 1;
          return (
            Math.abs(hostRect.x - viewBounds.x) <= tolerance &&
            Math.abs(hostRect.y - viewBounds.y) <= tolerance &&
            Math.abs(hostRect.width - viewBounds.width) <= tolerance &&
            Math.abs(hostRect.height - viewBounds.height) <= tolerance
          );
        }),
      { message: 'native WebContentsView bounds should match the visible host element' }
    )
    .toBe(true);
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
