import { chromium, expect, test } from '@playwright/test';
import type { Browser, Page } from '@playwright/test';
import { getCompiledAppExePath, getFreePort, killProcessTree, launchCompiledApp, waitForCdp } from '../helpers/launchApp';
import { createTestUserDataDir, removeTestUserDataDir } from '../helpers/userData';

test('allows deleting empty groups while blocking non-empty group deletion in the compiled Windows exe', async () => {
  const userDataDir = createTestUserDataDir('multi-browser-group-delete');
  const exePath = getCompiledAppExePath();
  let cdpPort = await getFreePort();
  let appProcess = launchCompiledApp({ exePath, cdpPort, userDataDir });
  let browser: Browser | null = null;

  try {
    await waitForCdp(cdpPort, appProcess);
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`);
    const shell = await waitForRendererPage(browser);
    await expect(shell.getByText('Multi Browser')).toBeVisible();

    const setupState = await shell.evaluate(async () => {
      let workspace = await window.multiBrowser.createGroup('非空分组');
      const nonEmptyGroupId = workspace?.groups.find((group) => group.name === '非空分组')?.id;
      if (!workspace || !nonEmptyGroupId) {
        throw new Error('Expected non-empty group to be created');
      }
      workspace = await window.multiBrowser.createContainer({
        groupId: nonEmptyGroupId,
        name: '非空分组容器',
        color: '#f5222d'
      });
      workspace = await window.multiBrowser.createGroup('空分组');
      return {
        nonEmptyGroupId,
        emptyGroupId: workspace?.groups.find((group) => group.name === '空分组')?.id ?? null
      };
    });
    expect(setupState.emptyGroupId).toBeTruthy();
    await expect(groupSection(shell, '非空分组')).toBeVisible();
    await expect(groupSection(shell, '空分组')).toBeVisible();

    await openGroupMenu(shell, '非空分组');
    await shell.getByRole('menuitem', { name: '删除分组' }).click();
    await expect(shell.locator('.operationToast')).toContainText('请先移动或删除分组内的容器：非空分组');
    await expect(groupSection(shell, '非空分组')).toBeVisible();

    await openGroupMenu(shell, '空分组');
    await shell.getByRole('menuitem', { name: '删除分组' }).click();
    await expect(shell.getByRole('dialog', { name: '删除分组' })).toBeVisible();
    await shell.getByRole('button', { name: '取消' }).click();
    await expect(groupSection(shell, '空分组')).toBeVisible();

    await openGroupMenu(shell, '空分组');
    await shell.getByRole('menuitem', { name: '删除分组' }).click();
    await shell.getByRole('button', { name: '确认删除' }).click();
    await expect(shell.locator('.operationToast')).toContainText('已删除分组：空分组');
    await expect(groupSection(shell, '空分组')).toHaveCount(0);
    await expect
      .poll(async () => getGroupNames(shell))
      .not.toContain('空分组');

    await browser.close();
    browser = null;
    await killProcessTree(appProcess);

    cdpPort = await getFreePort();
    appProcess = launchCompiledApp({ exePath, cdpPort, userDataDir });
    await waitForCdp(cdpPort, appProcess);
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`);
    const restartedShell = await waitForRendererPage(browser);

    await expect(groupSection(restartedShell, '空分组')).toHaveCount(0);
    await expect(groupSection(restartedShell, '非空分组')).toBeVisible();
    await expect
      .poll(async () => getGroupNames(restartedShell))
      .toContain('非空分组');
  } finally {
    await browser?.close().catch(() => undefined);
    await killProcessTree(appProcess);
    await removeTestUserDataDir(userDataDir);
  }
});

async function getGroupNames(shell: Page): Promise<string[]> {
  return shell.evaluate(async () => (await window.multiBrowser.testGetStateSnapshot?.())?.groups.map((group) => group.name) ?? []);
}

async function openGroupMenu(shell: Page, groupName: string): Promise<void> {
  const group = groupSection(shell, groupName);
  await expect(group).toBeVisible();
  await group.getByTitle(`分组操作 ${groupName}`).click();
}

function groupSection(shell: Page, name: string) {
  return shell.locator('.containerGroup').filter({
    has: shell.locator('.groupHeader strong').filter({ hasText: new RegExp(`^${escapeRegex(name)}$`) })
  });
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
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
