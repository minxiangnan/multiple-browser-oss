import { chromium, expect, test } from '@playwright/test';
import type { Browser, Locator, Page } from '@playwright/test';
import { getCompiledAppExePath, getFreePort, killProcessTree, launchCompiledApp, waitForCdp } from '../helpers/launchApp';
import { createTestUserDataDir, removeTestUserDataDir } from '../helpers/userData';

test('keeps main chrome-like controls named, hittable, and non-overlapping', async () => {
  const userDataDir = createTestUserDataDir('multi-browser-ui-controls-accessibility');
  const exePath = getCompiledAppExePath();
  const cdpPort = await getFreePort();
  const appProcess = launchCompiledApp({ exePath, cdpPort, userDataDir });
  let browser: Browser | null = null;

  try {
    await waitForCdp(cdpPort, appProcess);
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`);
    const shell = await waitForRendererPage(browser);
    await expect(shell.getByText('Multi Browser')).toBeVisible();

    await assertRequiredControls(shell);
    await expect(shell.getByTitle('独立窗口 DevTools')).toHaveCount(0);
    await expect(shell.getByTitle('缩小 DevTools')).toHaveCount(0);
    await expect(shell.getByTitle('扩大 DevTools')).toHaveCount(0);
    await expect(shell.getByRole('button', { name: 'F12' })).toHaveCount(0);
    await expect(shell.locator('.f12Button')).toHaveCount(0);
    await expect(shell.locator('.sidebarHeader')).toHaveCount(0);
    await expect(shell.getByTitle('收起侧栏')).toHaveCount(0);
    await expect(shell.getByTitle('展开侧栏')).toHaveCount(0);
    await expect(await findUnnamedVisibleControls(shell)).toEqual([]);
    await expect(await findCriticalOverlaps(shell)).toEqual([]);
    await expectContainerRowsIndented(shell);
    await expectContainerNameTypography(shell);

    const originalTab = await shell.evaluate(async () => {
      const state = await window.multiBrowser.stateGet();
      const id = state.activeTabByContainer[state.activeContainerId!];
      for (let index = 0; index < 10; index++) await window.multiBrowser.createActiveTab('about:blank');
      return id;
    });
    await expect(shell.locator('.topTab')).toHaveCount(11);
    await expect.poll(() => shell.evaluate(() => {
      const strip = document.querySelector('.topTabs')!;
      const active = strip.querySelector('.isActive')!.getBoundingClientRect();
      return strip.scrollWidth > strip.clientWidth && active.right <= strip.getBoundingClientRect().right + 1;
    })).toBe(true);
    await shell.getByTitle('新建标签页').click();
    await expect(shell.locator('.topTab')).toHaveCount(12);
    await shell.evaluate(async (original) => {
      const state = await window.multiBrowser.stateGet();
      for (const tab of state.tabs.filter((tab) => tab.id !== original)) await window.multiBrowser.closeTab(tab.id);
    }, originalTab);

    await shell.getByTitle('在此分组新建容器').first().click();
    const seededContainerDialog = shell.getByRole('dialog', { name: '新建容器' });
    await seededContainerDialog.getByRole('textbox', { name: '新容器名称' }).fill('UI Switcher');
    await seededContainerDialog.getByRole('button', { name: '创建容器' }).click();
    await expect(shell.getByTitle('切换容器')).toContainText('UI Switcher');

    await shell.getByTitle('切换容器').click();
    const switcher = shell.getByRole('menu', { name: '切换容器' });
    await expect(switcher).toBeVisible();
    await expect(switcher.getByRole('menuitemradio', { name: /UI Switcher/ })).toHaveAttribute('aria-checked', 'true');
    await shell.screenshot({ path: 'tests/artifacts/e2e-052-main-controls-accessibility.png', fullPage: true });
    await switcher.getByRole('menuitemradio', { name: /Admin/ }).click();
    await expect(shell.getByTitle('切换容器')).toContainText('Admin');
    await shell.getByTitle('切换容器').click();
    await shell.getByRole('menu', { name: '切换容器' }).getByRole('menuitemradio', { name: /UI Switcher/ }).click();
    await expect(shell.getByTitle('切换容器')).toContainText('UI Switcher');

    await expectPopoverDismissal(shell);

    const viewportPresetButton = shell.getByRole('button', { name: /1080p · 1920x1080/ });
    await viewportPresetButton.click();
    const viewportPresetMenu = shell.getByRole('menu', { name: '视口尺寸预设' });
    await expect(viewportPresetMenu).toBeVisible();
    await expectShellOverlayActive(shell);
    await expect(viewportPresetButton).toBeVisible();
    await expectNativeContentRestoredToHost(shell);
    await expect(shell.locator('.frameBadge')).toHaveCount(0);
    await viewportPresetMenu.getByRole('menuitem', { name: /2K/ }).click();
    await expect(viewportPresetMenu).toHaveCount(0);
    await expect(shell.getByRole('button', { name: /2K · 2560x1440/ })).toBeVisible();
    await expect(shell.locator('.frameBadge')).toHaveCount(0);

    await shell.getByTitle('打开收藏夹').click();
    await expect(shell.getByRole('dialog', { name: '收藏夹' })).toBeVisible();
    await expectShellOverlayActive(shell);
    await expectSidebarVisible(shell);
    await expectBrowserHostTransparentForFloatingOverlay(shell);
    await expectNativeContentRestoredToHost(shell);
    await shell.screenshot({ path: 'tests/artifacts/e2e-052-floating-popup-clearance.png', fullPage: true });
    await shell.getByTitle('打开收藏夹').click();
    await expectNativeContentRestoredToHost(shell);

    await shell.getByTitle('下载').click();
    await expect(shell.getByRole('dialog', { name: '下载内容' })).toBeVisible();
    await expectShellOverlayActive(shell);
    await expectSidebarVisible(shell);
    await expectNativeContentRestoredToHost(shell);
    await shell.getByTitle('下载').click();
    await expectNativeContentRestoredToHost(shell);

    await shell.getByTitle('更多').click();
    await expect(shell.getByRole('menu', { name: '更多菜单' })).toBeVisible();
    await expectShellOverlayActive(shell);
    await expectSidebarVisible(shell);
    await expectNativeContentRestoredToHost(shell);
    await shell.getByTitle('更多').click();
    await expectNativeContentRestoredToHost(shell);

    await shell.getByRole('button', { name: '新建分组' }).click();
    const groupDialog = shell.getByRole('dialog', { name: '新建分组' });
    await expect(groupDialog).toBeVisible();
    await expectShellOverlayActive(shell);
    await expectNativeContentRestoredToHost(shell);
    await groupDialog.getByRole('button', { name: '取消' }).click();
    await expectNativeContentRestoredToHost(shell);

    await shell.getByTitle('在此分组新建容器').first().click();
    const containerDialog = shell.getByRole('dialog', { name: '新建容器' });
    await expect(containerDialog).toBeVisible();
    await expectShellOverlayActive(shell);
    await expectNativeContentRestoredToHost(shell);
    await containerDialog.getByRole('button', { name: '取消' }).click();
    await expectNativeContentRestoredToHost(shell);

    await shell.getByTitle(/容器操作/).first().click();
    await shell.getByRole('menu').filter({ hasText: '清空容器数据' }).getByRole('menuitem', { name: '清空容器数据' }).click();
    const clearDialog = shell.getByRole('dialog', { name: '清空容器数据' });
    await expect(clearDialog).toBeVisible();
    await expectShellOverlayActive(shell);
    await expectNativeContentRestoredToHost(shell);
    await clearDialog.getByRole('button', { name: '取消' }).click();
    await expectNativeContentRestoredToHost(shell);

    await shell.getByTitle(/容器操作/).first().click();
    await shell.getByRole('menu').filter({ hasText: '权限记录' }).getByRole('menuitem', { name: '权限记录' }).click();
    const permissionDialog = shell.getByRole('dialog', { name: '权限记录' });
    await expect(permissionDialog).toBeVisible();
    await expectShellOverlayActive(shell);
    await expectNativeContentRestoredToHost(shell);
    await permissionDialog.getByRole('button', { name: '关闭' }).click();
    await expectNativeContentRestoredToHost(shell);

    await shell.getByTitle('刷新全部容器的全部 tab').click();
    const refreshDialog = shell.getByRole('dialog', { name: '刷新全部标签' });
    await expect(refreshDialog).toBeVisible();
    await expectShellOverlayActive(shell);
    await expectSidebarVisible(shell);
    await expectNativeContentRestoredToHost(shell);
    await refreshDialog.getByRole('button', { name: '取消' }).click();
    await expectNativeContentRestoredToHost(shell);

    await shell.getByTitle('扩展程序').click();
    const extensionMenu = shell.getByRole('menu', { name: '扩展程序菜单' });
    await expect(extensionMenu).toBeVisible();
    await expectShellOverlayActive(shell);
    await expect(shell.getByRole('region', { name: '扩展程序' })).toHaveCount(0);
    await expectSidebarVisible(shell);
    await expectNativeContentRestoredToHost(shell);
    await extensionMenu.getByRole('menuitem', { name: '管理扩展程序' }).click();
    await expect(shell.getByRole('region', { name: '扩展程序' })).toBeVisible();
    await shell.getByRole('button', { name: '返回浏览器' }).click();
    await expect(shell.getByRole('textbox', { name: '地址栏' })).toBeVisible();
  } finally {
    await browser?.close().catch(() => undefined);
    await killProcessTree(appProcess);
    await removeTestUserDataDir(userDataDir);
  }
});

async function assertRequiredControls(shell: Page): Promise<void> {
  const controls: Array<{ label: string; locator: Locator; minWidth?: number; minHeight?: number }> = [
    { label: '后退', locator: shell.getByTitle('后退') },
    { label: '前进', locator: shell.getByTitle('前进') },
    { label: '刷新', locator: shell.getByTitle('刷新') },
    { label: '首页', locator: shell.getByTitle('首页') },
    { label: '地址栏', locator: shell.getByRole('textbox', { name: '地址栏' }), minHeight: 18 },
    { label: '切换容器', locator: shell.getByTitle('切换容器') },
    { label: '打开收藏夹', locator: shell.getByTitle('打开收藏夹') },
    { label: '下载', locator: shell.getByTitle('下载') },
    { label: '扩展程序', locator: shell.getByTitle('扩展程序') },
    { label: '更多', locator: shell.getByTitle('更多') },
    { label: '视口预设', locator: shell.getByRole('button', { name: /1080p · 1920x1080/ }) },
    { label: '视口显示模式', locator: shell.getByRole('combobox', { name: /视口显示模式/ }) },
    { label: '底部 DevTools', locator: shell.getByTitle('底部 DevTools') },
    { label: '右侧 DevTools', locator: shell.getByTitle('右侧 DevTools') },
    { label: '新建分组', locator: shell.getByRole('button', { name: '新建分组' }) },
    { label: '新建容器', locator: shell.getByTitle('在此分组新建容器').first() },
    { label: '搜索容器', locator: shell.getByPlaceholder(/搜索容器/), minHeight: 18 },
    { label: '侧栏宽度拖动', locator: shell.getByLabel('调整侧栏宽度'), minWidth: 6, minHeight: 300 },
    { label: '全局刷新', locator: shell.getByTitle('刷新全部容器的全部 tab') }
  ];

  for (const control of controls) {
    await assertHittable(control);
  }

  await expect(shell.getByTitle('旋转')).toHaveCount(0);
  await expect(shell.getByTitle('锁定比例')).toHaveCount(0);
  await expect(shell.getByRole('textbox', { name: '视口宽度' })).toHaveCount(0);
  await expect(shell.getByRole('textbox', { name: '视口高度' })).toHaveCount(0);
}

async function assertHittable(control: { label: string; locator: Locator; minWidth?: number; minHeight?: number }): Promise<void> {
  await expect(control.locator, control.label).toBeVisible();
  const box = await control.locator.boundingBox();
  expect(box, `${control.label} bounding box`).not.toBeNull();
  expect(box!.width, `${control.label} width`).toBeGreaterThanOrEqual(control.minWidth ?? 24);
  expect(box!.height, `${control.label} height`).toBeGreaterThanOrEqual(control.minHeight ?? 24);
}

async function expectContainerRowsIndented(shell: Page): Promise<void> {
  await expect
    .poll(async () =>
      shell.evaluate(() => {
        const group = document.querySelector('.containerGroup');
        const groupHeader = group?.querySelector('.groupHeader');
        const containerRow = group?.querySelector('.containerRow');
        if (!groupHeader || !containerRow) {
          return 0;
        }
        return containerRow.getBoundingClientRect().left - groupHeader.getBoundingClientRect().left;
      })
    )
    .toBeGreaterThanOrEqual(20);
}

async function expectContainerNameTypography(shell: Page): Promise<void> {
  await expect
    .poll(async () =>
      shell.evaluate(() => {
        const containerName = document.querySelector<HTMLElement>('.containerRow span:nth-child(2)');
        if (!containerName) {
          return 0;
        }
        return Number.parseFloat(window.getComputedStyle(containerName).fontSize);
      })
    )
    .toBeLessThanOrEqual(13);
}

async function expectPopoverDismissal(shell: Page): Promise<void> {
  const clickSidebarBlank = async (): Promise<void> => {
    await shell.locator('.sidebar').click({ position: { x: 18, y: 760 } });
  };
  const pressEscape = async (): Promise<void> => {
    await shell.keyboard.press('Escape');
  };

  await shell.getByTitle(/分组操作/).first().click();
  await expect(shell.getByRole('menu').filter({ hasText: '上移分组' })).toBeVisible();
  await clickSidebarBlank();
  await expect(shell.getByRole('menu').filter({ hasText: '上移分组' })).toHaveCount(0);

  await shell.getByTitle(/容器操作/).first().click();
  await expect(shell.getByRole('menu').filter({ hasText: '清空容器数据' })).toBeVisible();
  await clickSidebarBlank();
  await expect(shell.getByRole('menu').filter({ hasText: '清空容器数据' })).toHaveCount(0);

  await shell.getByTitle('切换容器').click();
  await expect(shell.getByRole('menu', { name: '切换容器' })).toBeVisible();
  await clickSidebarBlank();
  await expect(shell.getByRole('menu', { name: '切换容器' })).toHaveCount(0);

  await shell.getByRole('button', { name: /1080p · 1920x1080/ }).click();
  await expect(shell.getByRole('menu', { name: '视口尺寸预设' })).toBeVisible();
  await pressEscape();
  await expect(shell.getByRole('menu', { name: '视口尺寸预设' })).toHaveCount(0);

  await shell.getByTitle('打开收藏夹').click();
  await expect(shell.getByRole('dialog', { name: '收藏夹' })).toBeVisible();
  await clickSidebarBlank();
  await expect(shell.getByRole('dialog', { name: '收藏夹' })).toHaveCount(0);

  await shell.getByTitle('下载').click();
  await expect(shell.getByRole('dialog', { name: '下载内容' })).toBeVisible();
  await clickSidebarBlank();
  await expect(shell.getByRole('dialog', { name: '下载内容' })).toHaveCount(0);

  await shell.getByTitle('更多').click();
  await expect(shell.getByRole('menu', { name: '更多菜单' })).toBeVisible();
  await clickSidebarBlank();
  await expect(shell.getByRole('menu', { name: '更多菜单' })).toHaveCount(0);

  await shell.getByTitle('扩展程序').click();
  await expect(shell.getByRole('menu', { name: '扩展程序菜单' })).toBeVisible();
  await clickSidebarBlank();
  await expect(shell.getByRole('menu', { name: '扩展程序菜单' })).toHaveCount(0);
}

async function findUnnamedVisibleControls(shell: Page): Promise<string[]> {
  return shell.evaluate(() => {
    const candidates = Array.from(document.querySelectorAll('button, input, [role="button"], [role="separator"]'));
    return candidates
      .filter((element) => {
        const rect = element.getBoundingClientRect();
        const style = window.getComputedStyle(element);
        return rect.width > 0 && rect.height > 0 && style.display !== 'none' && style.visibility !== 'hidden';
      })
      .map((element) => {
        const text = (element.textContent ?? '').replace(/\s+/g, ' ').trim();
        const name =
          element.getAttribute('aria-label') ??
          element.getAttribute('title') ??
          (element as HTMLInputElement).placeholder ??
          text;
        return {
          tag: element.tagName.toLowerCase(),
          className: element.getAttribute('class') ?? '',
          name: name.trim()
        };
      })
      .filter((item) => item.name.length === 0)
      .map((item) => `${item.tag}.${item.className}`);
  });
}

async function findCriticalOverlaps(shell: Page): Promise<string[]> {
  return shell.evaluate(() => {
    const groups = [
      { name: 'titlebar', selector: '.titlebar > .brand, .titlebar > .topTabs, .titlebar > .windowControls' },
      { name: 'sidebarSearch', selector: '.searchBox' },
      { name: 'navBar', selector: '.navBar > button, .navBar > form, .navBar > .containerSwitcherControl' },
      { name: 'viewportBar', selector: '.viewportBar > *' },
      { name: 'statusBar', selector: '.statusBar > span, .globalRefresh' }
    ];

    const isVisible = (element: Element): boolean => {
      const rect = element.getBoundingClientRect();
      const style = window.getComputedStyle(element);
      return rect.width > 0 && rect.height > 0 && style.display !== 'none' && style.visibility !== 'hidden';
    };

    const readableName = (element: Element): string =>
      (
        element.getAttribute('aria-label') ??
        element.getAttribute('title') ??
        (element.textContent ?? '').replace(/\s+/g, ' ').trim() ??
        element.tagName.toLowerCase()
      ).trim() || element.tagName.toLowerCase();

    const failures: string[] = [];
    for (const group of groups) {
      const items = Array.from(document.querySelectorAll(group.selector))
        .filter(isVisible)
        .map((element) => {
          const rect = element.getBoundingClientRect();
          return {
            name: readableName(element),
            left: rect.left,
            right: rect.right,
            top: rect.top,
            bottom: rect.bottom
          };
        });

      for (let firstIndex = 0; firstIndex < items.length; firstIndex += 1) {
        for (let secondIndex = firstIndex + 1; secondIndex < items.length; secondIndex += 1) {
          const first = items[firstIndex];
          const second = items[secondIndex];
          const xOverlap = Math.min(first.right, second.right) - Math.max(first.left, second.left);
          const yOverlap = Math.min(first.bottom, second.bottom) - Math.max(first.top, second.top);
          if (xOverlap > 1 && yOverlap > 1) {
            failures.push(`${group.name}: ${first.name} overlaps ${second.name}`);
          }
        }
      }
    }
    return failures;
  });
}

async function expectShellOverlayActive(shell: Page): Promise<void> {
  await expect(shell.locator('.appShell.hasFloatingUi')).toBeVisible();
}

async function expectSidebarVisible(shell: Page): Promise<void> {
  await expect(shell.locator('.sidebar')).toBeVisible();
  await expect(shell.locator('.rail')).toHaveCount(0);
}

async function expectNativeContentRestoredToHost(shell: Page): Promise<void> {
  await expect
    .poll(async () => {
      const host = await getHostBounds(shell);
      const view = await getNativeViewBounds(shell);
      if (!view) {
        return false;
      }
      return (
        Math.abs(view.x - host.x) <= 1 &&
        Math.abs(view.y - host.y) <= 1 &&
        Math.abs(view.width - host.width) <= 1 &&
        Math.abs(view.height - host.height) <= 1
      );
    })
    .toBe(true);
}

async function expectBrowserHostTransparentForFloatingOverlay(shell: Page): Promise<void> {
  await expect
    .poll(async () =>
      shell.evaluate(() => {
        const selectors = ['.contentStage', '.viewportScrollArea', '.viewportFrame', '.webContentsHost'];
        return selectors.map((selector) => {
          const element = document.querySelector(selector);
          return element ? window.getComputedStyle(element).backgroundColor : 'missing';
        });
      })
    )
    .toEqual(['rgba(0, 0, 0, 0)', 'rgba(0, 0, 0, 0)', 'rgba(0, 0, 0, 0)', 'rgba(0, 0, 0, 0)']);
}

async function getHostBounds(shell: Page): Promise<{ x: number; y: number; width: number; height: number }> {
  return shell.locator('[data-testid="webcontents-host"]').evaluate((element) => {
    const rect = element.getBoundingClientRect();
    return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
  });
}

async function getNativeViewBounds(shell: Page): Promise<{ x: number; y: number; width: number; height: number } | null> {
  return shell.evaluate(async () => (await window.multiBrowser.testGetStateSnapshot?.())?.viewBounds ?? null);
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
