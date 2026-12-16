import { chromium, expect, test } from '@playwright/test';
import type { Browser, Page } from '@playwright/test';
import type { TestStateSnapshot } from '../../../src/main/ipc/testIpc';
import { startFixtureServer } from '../fixtures/server';
import { closeMainWindow, getCompiledAppExePath, getFreePort, killProcessTree, launchCompiledApp, waitForCdp } from '../helpers/launchApp';
import { createTestUserDataDir, removeTestUserDataDir } from '../helpers/userData';

let capturedPresetMenu = false;

test('keeps viewport presets isolated per container after switching and restart', async () => {
  const userDataDir = createTestUserDataDir('multi-browser-viewport-presets');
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

    const setup = await shell.evaluate(async () => {
      const workspace = await window.multiBrowser.createContainer({ groupId: 'g_work', name: 'Tester A', color: '#ff6a00' });
      const admin = workspace?.containers.find((container) => container.name === 'Admin');
      const tester = workspace?.containers.find((container) => container.name === 'Tester A');
      if (!workspace || !admin || !tester) {
        throw new Error('Expected Admin and Tester A containers');
      }
      return { adminId: admin.id, testerId: tester.id };
    });

    await activateContainer(shell, setup.adminId);
    await expect(shell.locator('.frameBadge')).toHaveCount(0);
    await navigateAddress(shell, browser, `${fixtureServer.baseUrl}/responsive?container=admin`);

    await activateContainer(shell, setup.testerId);
    await selectPreset(shell, /iPhone 15/);
    await expect(shell.locator('.frameBadge')).toHaveCount(0);
    await navigateAddress(shell, browser, `${fixtureServer.baseUrl}/responsive?container=tester`);

    await activateContainer(shell, setup.adminId);
    await expectViewport(shell, setup.adminId, { presetId: '1080p', width: 1920, height: 1080, scale: 1 });
    await expect(shell.locator('.frameBadge')).toHaveCount(0);
    await activateContainer(shell, setup.testerId);
    await expectViewport(shell, setup.testerId, { presetId: 'iphone_15', width: 393, height: 852, scale: 1 });
    await expect(shell.locator('.frameBadge')).toHaveCount(0);
    await shell.screenshot({ path: 'tests/artifacts/e2e-016-viewport-presets.png', fullPage: true });

    await closeMainWindow(shell);
    await waitForProcessExit(appProcess);
    await browser.close().catch(() => undefined);
    browser = null;

    cdpPort = await getFreePort();
    appProcess = launchCompiledApp({ exePath, cdpPort, userDataDir, fixtureBaseUrl: fixtureServer.baseUrl });
    await waitForCdp(cdpPort, appProcess);
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`);
    const restartedShell = await waitForRendererPage(browser);

    await activateContainer(restartedShell, setup.adminId);
    await expectViewport(restartedShell, setup.adminId, { presetId: '1080p', width: 1920, height: 1080, scale: 1 });
    await expect(restartedShell.locator('.frameBadge')).toHaveCount(0);
    await activateContainer(restartedShell, setup.testerId);
    await expectViewport(restartedShell, setup.testerId, { presetId: 'iphone_15', width: 393, height: 852, scale: 1 });
    await expect(restartedShell.locator('.frameBadge')).toHaveCount(0);
  } finally {
    await browser?.close().catch(() => undefined);
    await killProcessTree(appProcess);
    await fixtureServer.close();
    await removeTestUserDataDir(userDataDir);
  }
});

test('applies a visible browser viewport size when selecting a preset from the dropdown', async () => {
  const userDataDir = createTestUserDataDir('multi-browser-visible-viewport-preset');
  const exePath = getCompiledAppExePath();
  const cdpPort = await getFreePort();
  const appProcess = launchCompiledApp({ exePath, cdpPort, userDataDir });
  let browser: Browser | null = null;

  try {
    await waitForCdp(cdpPort, appProcess);
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`);
    const shell = await waitForRendererPage(browser);
    await expect(shell.getByText('Multi Browser')).toBeVisible();

    const setup = await shell.evaluate(async () => {
      const state = await window.multiBrowser.testGetStateSnapshot?.();
      if (!state?.activeContainerId) {
        throw new Error('Expected an active container');
      }
      return { adminId: state.activeContainerId };
    });

    await expect(getViewportModeSelect(shell)).toHaveAttribute('data-value', 'fit');
    await selectPreset(shell, /2K/);
    await expectViewport(shell, setup.adminId, {
      presetId: '2k',
      width: 2560,
      height: 1440,
      fitToWindow: false
    });
    await expect(getViewportModeSelect(shell)).toHaveAttribute('data-value', 'fixed');
    await expectVisibleNativeViewportSize(shell, { width: 2560, height: 1440 });
  } finally {
    await browser?.close().catch(() => undefined);
    await killProcessTree(appProcess);
    await removeTestUserDataDir(userDataDir);
  }
});

test('persists scale and Fit per container without exposing viewport rotation', async () => {
  const userDataDir = createTestUserDataDir('multi-browser-viewport-scale-fit');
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
      const workspace = await window.multiBrowser.createContainer({ groupId: 'g_work', name: 'Viewport Control', color: '#ff6a00' });
      const admin = workspace?.containers.find((container) => container.name === 'Admin');
      const control = workspace?.containers.find((container) => container.name === 'Viewport Control');
      if (!workspace || !admin || !control) {
        throw new Error('Expected Admin and Viewport Control containers');
      }
      return { adminId: admin.id, controlId: control.id };
    });

    await activateContainer(shell, setup.adminId);
    await selectPreset(shell, /iPhone 15/);
    await expect(getViewportModeSelect(shell)).toHaveAttribute('data-value', 'fixed');
    await getViewportModeSelect(shell).click();
    await shell.getByRole('option', { name: '填满', exact: true }).click();
    await expect(getViewportModeSelect(shell)).toHaveAttribute('data-value', 'fit');
    await shell.getByRole('combobox', { name: '视口缩放' }).click();
    await shell.getByRole('option', { name: '80%', exact: true }).click();
    await expect(shell.getByTitle('旋转')).toHaveCount(0);
    await expect(shell.locator('.frameBadge')).toHaveCount(0);
    await expectViewport(shell, setup.adminId, {
      presetId: 'iphone_15',
      width: 393,
      height: 852,
      scale: 0.8,
      rotated: false,
      fitToWindow: true
    });

    await activateContainer(shell, setup.controlId);
    await expectViewport(shell, setup.controlId, {
      presetId: '1080p',
      width: 1920,
      height: 1080,
      scale: 1,
      rotated: false,
      fitToWindow: true
    });
    await expect(shell.locator('.frameBadge')).toHaveCount(0);
    await activateContainer(shell, setup.adminId);
    await expect(shell.locator('.frameBadge')).toHaveCount(0);
    await shell.screenshot({ path: 'tests/artifacts/e2e-018-viewport-scale-fit.png', fullPage: true });

    await closeMainWindow(shell);
    await waitForProcessExit(appProcess);
    await browser.close().catch(() => undefined);
    browser = null;

    cdpPort = await getFreePort();
    appProcess = launchCompiledApp({ exePath, cdpPort, userDataDir });
    await waitForCdp(cdpPort, appProcess);
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`);
    const restartedShell = await waitForRendererPage(browser);

    await activateContainer(restartedShell, setup.adminId);
    await expect(restartedShell.getByTitle('旋转')).toHaveCount(0);
    await expectViewport(restartedShell, setup.adminId, {
      presetId: 'iphone_15',
      width: 393,
      height: 852,
      scale: 0.8,
      rotated: false,
      fitToWindow: true
    });
    await expect(restartedShell.locator('.frameBadge')).toHaveCount(0);
    await activateContainer(restartedShell, setup.controlId);
    await expectViewport(restartedShell, setup.controlId, {
      presetId: '1080p',
      width: 1920,
      height: 1080,
      scale: 1,
      rotated: false,
      fitToWindow: true
    });
    await expect(restartedShell.locator('.frameBadge')).toHaveCount(0);
  } finally {
    await browser?.close().catch(() => undefined);
    await killProcessTree(appProcess);
    await removeTestUserDataDir(userDataDir);
  }
});

test('keeps fixed viewport scrollbars attached to the browser content edge', async () => {
  const userDataDir = createTestUserDataDir('multi-browser-fixed-viewport-scroll-edge');
  const exePath = getCompiledAppExePath();
  const cdpPort = await getFreePort();
  const appProcess = launchCompiledApp({ exePath, cdpPort, userDataDir });
  let browser: Browser | null = null;

  try {
    await waitForCdp(cdpPort, appProcess);
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`);
    const shell = await waitForRendererPage(browser);
    await expect(shell.getByText('Multi Browser')).toBeVisible();

    await selectPreset(shell, /4K/);
    await getViewportModeSelect(shell).click();
    await shell.getByRole('option', { name: '固定', exact: true }).click();
    await expect(getViewportModeSelect(shell)).toHaveAttribute('data-value', 'fixed');
    await expectFixedViewportStartsAtContentEdge(shell);
    await expectHostToMatchNativeViewBounds(shell);
    await shell.screenshot({ path: 'tests/artifacts/e2e-053-fixed-viewport-scroll-edge.png', fullPage: true });

    await shell.evaluate(() => {
      const scrollArea = document.querySelector<HTMLElement>('.viewportScrollArea');
      if (!scrollArea) {
        throw new Error('Missing fixed viewport scroll area');
      }
      scrollArea.scrollLeft += 160;
    });
    await expectHostToMatchNativeViewBounds(shell);

    await shell.evaluate(async () => {
      await window.multiBrowser.updateActiveViewport({ presetId: 'custom', width: 1080, height: 1920 });
    });
    await expect(shell.locator('.frameBadge')).toHaveCount(0);
    await expectFixedNarrowViewportScrollbarAtBrowserEdge(shell);
    await expectHostToMatchNativeViewBounds(shell);
    await shell.screenshot({ path: 'tests/artifacts/e2e-053-fixed-viewport-narrow-scroll-edge.png', fullPage: true });
  } finally {
    await browser?.close().catch(() => undefined);
    await killProcessTree(appProcess);
    await removeTestUserDataDir(userDataDir);
  }
});

test('zooms the viewport with Ctrl mouse wheel over web content and persists the scale', async () => {
  const userDataDir = createTestUserDataDir('multi-browser-ctrl-wheel-zoom');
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

    const state = await shell.evaluate(async () => window.multiBrowser.testGetStateSnapshot?.());
    const adminId = state?.containers.find((container) => container.name === 'Admin')?.id;
    if (!adminId) {
      throw new Error('Expected Admin container');
    }

    await navigateAddress(shell, browser, `${fixtureServer.baseUrl}/responsive?container=admin`);
    await expect(shell.getByRole('combobox', { name: '视口缩放' })).toHaveAttribute('data-value', '1');
    await expect(shell.locator('.frameBadge')).toHaveCount(0);

    await zoomContentWithCtrlWheel(shell, 'in');
    await expect(shell.getByRole('combobox', { name: '视口缩放' })).toHaveAttribute('data-value', '1.1');
    await expect(shell.locator('.frameBadge')).toHaveCount(0);
    await expectViewport(shell, adminId, { scale: 1.1 });

    await zoomContentWithCtrlWheel(shell, 'out');
    await expect(shell.getByRole('combobox', { name: '视口缩放' })).toHaveAttribute('data-value', '1');
    await expect(shell.locator('.frameBadge')).toHaveCount(0);
    await expectViewport(shell, adminId, { scale: 1 });

    await zoomContentWithCtrlWheel(shell, 'in');
    await expect(shell.getByRole('combobox', { name: '视口缩放' })).toHaveAttribute('data-value', '1.1');

    await closeMainWindow(shell);
    await waitForProcessExit(appProcess);
    await browser.close().catch(() => undefined);
    browser = null;

    cdpPort = await getFreePort();
    appProcess = launchCompiledApp({ exePath, cdpPort, userDataDir, fixtureBaseUrl: fixtureServer.baseUrl });
    await waitForCdp(cdpPort, appProcess);
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`);
    const restartedShell = await waitForRendererPage(browser);

    await expect(restartedShell.getByRole('combobox', { name: '视口缩放' })).toHaveAttribute('data-value', '1.1');
    await expect(restartedShell.locator('.frameBadge')).toHaveCount(0);
    await expectViewport(restartedShell, adminId, { scale: 1.1 });
  } finally {
    await browser?.close().catch(() => undefined);
    await killProcessTree(appProcess);
    await fixtureServer.close();
    await removeTestUserDataDir(userDataDir);
  }
});

async function selectPreset(shell: Page, targetName: RegExp): Promise<void> {
  await shell.locator('.presetButton').click();
  const menu = shell.getByRole('menu', { name: '视口尺寸预设' });
  await expect(menu).toBeVisible();
  if (!capturedPresetMenu) {
    await shell.screenshot({ path: 'tests/artifacts/e2e-viewport-preset-menu.png', fullPage: true });
    capturedPresetMenu = true;
  }
  await menu.getByRole('menuitem', { name: targetName }).click();
  await expect(menu).toHaveCount(0);
}

function getViewportModeSelect(shell: Page) {
  return shell.getByRole('combobox', { name: /视口显示模式/ });
}

async function zoomContentWithCtrlWheel(shell: Page, direction: 'in' | 'out'): Promise<void> {
  const result = await shell.evaluate(async (nextDirection) => {
    const before = await window.multiBrowser.testGetStateSnapshot?.();
    const sent = await window.multiBrowser.testSendActiveTabCtrlWheel?.({ direction: nextDirection });
    const after = await window.multiBrowser.testGetStateSnapshot?.();
    return {
      sent,
      beforeScale: before?.containers.find((container) => container.id === before.activeContainerId)?.viewport.scale,
      afterScale: after?.containers.find((container) => container.id === after.activeContainerId)?.viewport.scale
    };
  }, direction);
  expect(result).toMatchObject({
    sent: { ok: true },
    afterScale: direction === 'in' ? (result.beforeScale ?? 1) + 0.1 : (result.beforeScale ?? 1) - 0.1
  });
}

async function navigateAddress(shell: Page, browser: Browser, input: string): Promise<Page> {
  await shell.getByRole('textbox', { name: '地址栏' }).fill(input);
  await shell.getByRole('textbox', { name: '地址栏' }).press('Enter');
  return waitForTabPage(browser, input);
}

async function activateContainer(shell: Page, containerId: string): Promise<void> {
  await shell.evaluate(async (id) => window.multiBrowser.activateContainer(id), containerId);
}

async function expectViewport(
  shell: Page,
  containerId: string,
  expected: Partial<TestStateSnapshot['containers'][number]['viewport']>
): Promise<void> {
  await expect.poll(() => getContainerViewport(shell, containerId)).toMatchObject(expected);
}

async function getContainerViewport(
  shell: Page,
  containerId: string
): Promise<TestStateSnapshot['containers'][number]['viewport'] | null> {
  return shell.evaluate(async (id) => {
    const state = await window.multiBrowser.testGetStateSnapshot?.();
    return state?.containers.find((container) => container.id === id)?.viewport ?? null;
  }, containerId);
}

async function expectFixedViewportStartsAtContentEdge(shell: Page): Promise<void> {
  await expect
    .poll(
      async () =>
        shell.evaluate(() => {
          const stage = document.querySelector<HTMLElement>('.contentStage');
          const scrollArea = document.querySelector<HTMLElement>('.viewportScrollArea');
          const host = document.querySelector<HTMLElement>('[data-testid="webcontents-host"]');
          if (!stage || !scrollArea || !host) {
            return false;
          }
          const tolerance = 1;
          const stageRect = stage.getBoundingClientRect();
          const hostRect = host.getBoundingClientRect();
          return stage.scrollLeft === 0 && scrollArea.scrollLeft === 0 && Math.abs(hostRect.x - stageRect.x) <= tolerance;
        }),
      { message: 'fixed viewport should start at the content edge instead of auto-centering and looking detached' }
    )
    .toBe(true);
}

async function expectFixedNarrowViewportScrollbarAtBrowserEdge(shell: Page): Promise<void> {
  await expect
    .poll(
      async () =>
        shell.evaluate(() => {
          const stage = document.querySelector<HTMLElement>('.contentStage');
          const scrollArea = document.querySelector<HTMLElement>('.viewportScrollArea');
          const host = document.querySelector<HTMLElement>('[data-testid="webcontents-host"]');
          if (!stage || !scrollArea || !host) {
            return null;
          }
          const stageRect = stage.getBoundingClientRect();
          const scrollRect = scrollArea.getBoundingClientRect();
          const hostRect = host.getBoundingClientRect();
          return {
            hostLeft: Math.round(hostRect.left),
            hostRight: Math.round(hostRect.right),
            scrollLeft: Math.round(scrollRect.left),
            scrollRight: Math.round(scrollRect.right),
            stageLeft: Math.round(stageRect.left),
            stageRight: Math.round(stageRect.right),
            scrollAreaScrollLeft: scrollArea.scrollLeft,
            stageScrollLeft: stage.scrollLeft,
            scrollAreaWidth: Math.round(scrollRect.width)
          };
        }),
      { message: 'narrow fixed viewport scroll area should end at the browser content right edge, not at the whole stage right edge' }
    )
    .toMatchObject({
      hostLeft: expect.any(Number),
      hostRight: expect.any(Number),
      scrollLeft: expect.any(Number),
      scrollRight: expect.any(Number),
      stageLeft: expect.any(Number),
      stageRight: expect.any(Number),
      scrollAreaScrollLeft: 0,
      stageScrollLeft: 0,
      scrollAreaWidth: 1080
    });

  const geometry = await shell.evaluate(() => {
    const stage = document.querySelector<HTMLElement>('.contentStage');
    const scrollArea = document.querySelector<HTMLElement>('.viewportScrollArea');
    const host = document.querySelector<HTMLElement>('[data-testid="webcontents-host"]');
    if (!stage || !scrollArea || !host) {
      throw new Error('Missing fixed viewport geometry elements');
    }
    const stageRect = stage.getBoundingClientRect();
    const scrollRect = scrollArea.getBoundingClientRect();
    const hostRect = host.getBoundingClientRect();
    return {
      hostLeft: Math.round(hostRect.left),
      hostRight: Math.round(hostRect.right),
      scrollLeft: Math.round(scrollRect.left),
      scrollRight: Math.round(scrollRect.right),
      stageLeft: Math.round(stageRect.left),
      stageRight: Math.round(stageRect.right)
    };
  });
  expect(geometry.scrollLeft).toBe(geometry.stageLeft);
  expect(geometry.hostLeft).toBe(geometry.scrollLeft);
  expect(Math.abs(geometry.scrollRight - geometry.hostRight)).toBeLessThanOrEqual(20);
  expect(geometry.scrollRight).toBeLessThan(geometry.stageRight - 8);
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
      { message: 'native WebContentsView bounds should follow the scrolled fixed viewport host' }
    )
    .toBe(true);
}

async function expectVisibleNativeViewportSize(shell: Page, expected: { width: number; height: number }): Promise<void> {
  await expect
    .poll(
      async () =>
        shell.evaluate(async () => {
          const state = await window.multiBrowser.testGetStateSnapshot?.();
          if (!state?.viewBounds) {
            return null;
          }
          return {
            width: state.viewBounds.width,
            height: state.viewBounds.height
          };
        }),
      { message: 'native WebContentsView bounds should reflect the selected preset size' }
    )
    .toEqual(expected);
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
