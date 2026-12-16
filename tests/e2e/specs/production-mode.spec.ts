import { chromium, expect, test } from '@playwright/test';
import type { Browser, Page } from '@playwright/test';
import { once } from 'node:events';
import {
  closeMainWindow,
  getCompiledAppExePath,
  getFreePort,
  killProcessTree,
  launchProductionCompiledApp,
  waitForCdp
} from '../helpers/launchApp';
import { createTestUserDataDir, removeTestUserDataDir } from '../helpers/userData';

test('does not expose E2E-only test APIs in production app launches', async () => {
  test.setTimeout(90_000);

  const exePath = getCompiledAppExePath();
  const cdpPort = await getFreePort();
  const userDataDir = createTestUserDataDir('multi-browser-production-mode');
  const appProcess = launchProductionCompiledApp({
    exePath,
    cdpPort,
    userDataDir,
    extraEnv: {
      MB_E2E: '1',
      MB_TEST_USER_DATA: 'D:/should-not-reach-production-app',
      MB_FIXTURE_BASE_URL: 'http://127.0.0.1:1'
    }
  });
  let browser: Browser | null = null;

  try {
    await waitForCdp(cdpPort, appProcess);
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`);
    const shell = await waitForRendererPage(browser);
    await expect(shell.getByText('Multi Browser')).toBeVisible();

    const apiShape = await shell.evaluate(async () => ({
      stateGet: typeof window.multiBrowser.stateGet,
      testGetStateSnapshot: typeof window.multiBrowser.testGetStateSnapshot,
      testGetPartitionSummary: typeof window.multiBrowser.testGetPartitionSummary,
      testSendActiveTabCtrlWheel: typeof window.multiBrowser.testSendActiveTabCtrlWheel,
      testSendActiveTabF12: typeof window.multiBrowser.testSendActiveTabF12,
      activeContainerId: (await window.multiBrowser.stateGet()).activeContainerId
    }));

    expect(apiShape).toEqual({
      stateGet: 'function',
      testGetStateSnapshot: 'undefined',
      testGetPartitionSummary: 'undefined',
      testSendActiveTabCtrlWheel: 'undefined',
      testSendActiveTabF12: 'undefined',
      activeContainerId: 'c_admin'
    });

    if (process.platform === 'darwin') {
      await closeMainWindow(shell);
    }
    const duplicate = launchProductionCompiledApp({ exePath, cdpPort: await getFreePort(), userDataDir });
    try {
      const [exitCode] = await once(duplicate, 'exit', { signal: AbortSignal.timeout(15_000) });
      expect(exitCode).toBe(0);
      const activeShell = await waitForRendererPage(browser);
      await expect(activeShell.getByText('Multi Browser')).toBeVisible();
    } finally {
      await killProcessTree(duplicate);
    }
  } finally {
    await browser?.close().catch(() => undefined);
    await killProcessTree(appProcess);
    await removeTestUserDataDir(userDataDir);
  }
});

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
  throw new Error('Timed out waiting for production renderer page');
}
