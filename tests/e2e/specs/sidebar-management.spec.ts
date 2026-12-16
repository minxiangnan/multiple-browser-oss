import { chromium, expect, test } from '@playwright/test';
import type { Browser, Page } from '@playwright/test';
import { startFixtureServer } from '../fixtures/server';
import { closeMainWindow, getCompiledAppExePath, getFreePort, killProcessTree, launchCompiledApp, waitForCdp } from '../helpers/launchApp';
import { createTestUserDataDir, removeTestUserDataDir } from '../helpers/userData';

test('keeps sidebar creation scoped to groups and preserves renamed container identity', async () => {
  const userDataDir = createTestUserDataDir('multi-browser-sidebar-management');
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

    await expect(shell.getByRole('button', { name: '新建分组' })).toBeVisible();
    await expect(shell.getByRole('button', { name: '新建容器', exact: true })).toHaveCount(0);

    await shell.getByRole('button', { name: '新建分组' }).click();
    const createGroupDialog = shell.getByRole('dialog', { name: '新建分组' });
    await expect(createGroupDialog).toBeVisible();
    await expect(createGroupDialog.locator('p')).toHaveCount(0);
    await shell.getByPlaceholder('分组名称').fill('客户环境 UI');
    await shell.getByRole('button', { name: '创建', exact: true }).click();
    const clientGroup = groupSection(shell, '客户环境 UI');
    await expect(clientGroup).toBeVisible();

    await clientGroup.getByTitle('在此分组新建容器').click();
    const createContainerDialog = shell.getByRole('dialog', { name: '新建容器' });
    await expect(createContainerDialog).toBeVisible();
    await expect(createContainerDialog.locator('p')).toHaveCount(0);
    await expect(createContainerDialog.locator('.groupChoice')).toHaveCount(0);
    await expect(createContainerDialog).toContainText('所属分组');
    await expect(createContainerDialog).toContainText('客户环境 UI');
    await shell.getByLabel('新容器名称').fill('Client UI');
    await createContainerDialog.getByLabel('选择颜色 #f5222d').click();
    await shell.getByRole('button', { name: '创建容器' }).click();

    await expect(containerRowInGroup(shell, '客户环境 UI', 'Client UI')).toBeVisible();
    await expect(containerRowInGroup(shell, '工作账号', 'Client UI')).toHaveCount(0);
    await expect(shell.locator('.containerPill')).toContainText('Client UI');

    const created = await getContainerByName(shell, 'Client UI');
    if (!created) {
      throw new Error('Expected Client UI container to be created');
    }
    const createdId = created.id;
    expect(created).toMatchObject({
      groupName: '客户环境 UI',
      color: '#f5222d',
      partition: `persist:${createdId}`
    });

    await navigateActiveTab(shell, browser, `${fixtureServer.baseUrl}/login?user=client_ui`);
    const beforeRenamePartition = await shell.evaluate(
      async (containerId) => window.multiBrowser.testGetPartitionSummary?.({ containerId }),
      createdId
    );
    expect(beforeRenamePartition?.cookieNames).toEqual(expect.arrayContaining(['mb_user']));

    const createdRow = containerRowInGroup(shell, '客户环境 UI', 'Client UI');
    await createdRow.getByTitle('重命名容器 Client UI').click();
    await shell.getByLabel('容器名称').fill('Client UI Renamed');
    await shell.getByLabel('容器名称').press('Enter');
    await expect(containerRowInGroup(shell, '客户环境 UI', 'Client UI Renamed')).toBeVisible();
    await expect(containerRowInGroup(shell, '客户环境 UI', 'Client UI')).toHaveCount(0);

    const renamedRow = containerRowInGroup(shell, '客户环境 UI', 'Client UI Renamed');
    await renamedRow.getByTitle('容器操作 Client UI Renamed').click();
    await shell.getByRole('menuitem', { name: '编辑备注' }).click();
    const noteDialog = shell.getByRole('dialog', { name: '容器备注' });
    await expect(noteDialog).toBeVisible();
    await expect(noteDialog).toContainText('Client UI Renamed');
    await noteDialog.getByRole('textbox', { name: '容器备注内容' }).fill('账号：client-ui@example.com\n密码：plain-text-by-user-choice');
    await noteDialog.getByRole('button', { name: '保存备注' }).click();
    await expect(renamedRow.getByTitle('查看备注 Client UI Renamed')).toBeVisible();

    const renamed = await getContainerById(shell, createdId);
    expect(renamed).toMatchObject({
      id: createdId,
      name: 'Client UI Renamed',
      groupName: '客户环境 UI',
      color: '#f5222d',
      partition: `persist:${createdId}`,
      note: '账号：client-ui@example.com\n密码：plain-text-by-user-choice'
    });

    await shell.screenshot({ path: 'tests/artifacts/e2e-003-005-sidebar-create-rename.png', fullPage: true });

    await closeMainWindow(shell);
    await waitForProcessExit(appProcess);
    await browser.close().catch(() => undefined);
    browser = null;

    cdpPort = await getFreePort();
    appProcess = launchCompiledApp({ exePath, cdpPort, userDataDir, fixtureBaseUrl: fixtureServer.baseUrl });
    await waitForCdp(cdpPort, appProcess);
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`);
    const restartedShell = await waitForRendererPage(browser);

    await expect(containerRowInGroup(restartedShell, '客户环境 UI', 'Client UI Renamed')).toBeVisible();
    await expect
      .poll(async () => getContainerById(restartedShell, createdId))
      .toMatchObject({
        id: createdId,
        name: 'Client UI Renamed',
        groupName: '客户环境 UI',
        color: '#f5222d',
        partition: `persist:${createdId}`
      });
    await restartedShell.evaluate(async (containerId) => window.multiBrowser.activateContainer(containerId), createdId);
    await expect(restartedShell.locator('.containerPill')).toContainText('Client UI Renamed');
    const restartedRow = containerRowInGroup(restartedShell, '客户环境 UI', 'Client UI Renamed');
    await expect(restartedRow.getByTitle('查看备注 Client UI Renamed')).toBeVisible();

    await restartedRow.getByTitle('查看备注 Client UI Renamed').click();
    const restoredNoteDialog = restartedShell.getByRole('dialog', { name: '容器备注' });
    await expect(restoredNoteDialog.getByRole('textbox', { name: '容器备注内容' })).toHaveValue(
      '账号：client-ui@example.com\n密码：plain-text-by-user-choice'
    );
    await restoredNoteDialog.getByRole('textbox', { name: '容器备注内容' }).fill('账号：client-ui@example.com\n密码：updated-plain-text');
    await restoredNoteDialog.getByRole('button', { name: '保存备注' }).click();
    await expect
      .poll(async () => getContainerById(restartedShell, createdId))
      .toMatchObject({ note: '账号：client-ui@example.com\n密码：updated-plain-text' });

    await restartedRow.getByTitle('查看备注 Client UI Renamed').click();
    const clearNoteDialog = restartedShell.getByRole('dialog', { name: '容器备注' });
    await clearNoteDialog.getByRole('button', { name: '清空备注' }).click();
    await expect(restartedRow.getByTitle('查看备注 Client UI Renamed')).toHaveCount(0);
    await expect
      .poll(async () => getContainerById(restartedShell, createdId))
      .toMatchObject({ note: undefined });

    const whoami = await navigateActiveTab(restartedShell, browser, `${fixtureServer.baseUrl}/whoami?phase=restart`);
    await expect.poll(() => readWhoami(whoami)).toMatchObject({
      cookieUser: 'client_ui',
      localUser: 'client_ui'
    });
    await restartedShell.evaluate(async () => {
      for (let i = 0; i < 21; i++) await window.multiBrowser.createGroup(`菜单位置 ${i}`);
    });
    const list = restartedShell.locator('.groupList');
    const lastGroup = restartedShell.getByTitle('分组操作 菜单位置 20');
    await lastGroup.click();
    await expect(list.locator('.groupActionMenu')).toHaveClass(/opensAbove/);
    await restartedShell.keyboard.press('Escape');
    await restartedShell.evaluate(async () => {
      const state = await window.multiBrowser.stateGet();
      const groupId = state.groups.find((group) => group.name === '菜单位置 20')!.id;
      await window.multiBrowser.createContainer({ groupId, name: '底部容器' });
    });
    const trigger = restartedShell.getByTitle('容器操作 底部容器');
    await trigger.scrollIntoViewIfNeeded();
    await list.evaluate((element) => { element.scrollTop = element.scrollHeight; });
    await trigger.click();
    const menu = list.getByRole('menu');
    await expect(menu).toHaveClass(/opensAbove/);
    const bounds = (await menu.boundingBox())!;
    expect(bounds.y).toBeGreaterThanOrEqual((await list.boundingBox())!.y);
    expect(bounds.y + bounds.height).toBeLessThanOrEqual((await trigger.boundingBox())!.y);
    await menu.getByText('删除容器').click();
    await expect(restartedShell.getByRole('dialog')).toBeVisible();
  } finally {
    await browser?.close().catch(() => undefined);
    await killProcessTree(appProcess);
    await fixtureServer.close();
    await removeTestUserDataDir(userDataDir);
  }
});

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

async function navigateActiveTab(shell: Page, browser: Browser, url: string): Promise<Page> {
  await shell.evaluate(async (targetUrl) => window.multiBrowser.navigateActiveTab(targetUrl), url);
  return waitForTabPage(browser, url);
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

function containerRowInGroup(shell: Page, groupName: string, containerName: string) {
  return groupSection(shell, groupName).locator('.containerRow').filter({
    has: shell.locator('span').filter({ hasText: new RegExp(`^${escapeRegex(containerName)}$`) })
  });
}

function groupSection(shell: Page, name: string) {
  return shell.locator('.containerGroup').filter({
    has: shell.locator('.groupHeader strong').filter({ hasText: new RegExp(`^${escapeRegex(name)}$`) })
  });
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function getContainerByName(shell: Page, name: string): Promise<ContainerSummary | undefined> {
  return shell.evaluate(async (containerName) => {
    const state = await window.multiBrowser.testGetStateSnapshot?.();
    const container = state?.containers.find((item) => item.name === containerName);
    const group = state?.groups.find((item) => item.id === container?.groupId);
    return container
      ? {
          id: container.id,
          name: container.name,
          color: container.color,
          groupName: group?.name,
          partition: `persist:${container.id}`,
          note: container.note
        }
      : undefined;
  }, name);
}

async function getContainerById(shell: Page, id: string): Promise<ContainerSummary | undefined> {
  return shell.evaluate(async (containerId) => {
    const state = await window.multiBrowser.testGetStateSnapshot?.();
    const container = state?.containers.find((item) => item.id === containerId);
    const group = state?.groups.find((item) => item.id === container?.groupId);
    return container
      ? {
          id: container.id,
          name: container.name,
          color: container.color,
          groupName: group?.name,
          partition: `persist:${container.id}`,
          note: container.note
        }
      : undefined;
  }, id);
}

async function readWhoami(page: Page): Promise<{ cookieUser: string; localUser: string }> {
  return page.evaluate(() => ({
    cookieUser: document.querySelector('#cookie-user')?.textContent ?? '',
    localUser: document.querySelector('#local-user')?.textContent ?? ''
  }));
}

interface ContainerSummary {
  id: string;
  name: string;
  color: string;
  groupName: string | undefined;
  partition: string;
  note?: string;
}
