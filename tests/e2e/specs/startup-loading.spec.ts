import { chromium, expect, test, type Browser } from '@playwright/test';
import { mkdirSync, readdirSync, rmdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createDefaultWorkspace } from '../../../src/main/domain/workspace';
import { closeMainWindow, getFreePort, killProcessTree, launchCompiledApp, waitForCdp } from '../helpers/launchApp';
import { createTestUserDataDir, removeTestUserDataDir } from '../helpers/userData';

function seedWorkspace(userDataDir: string) {
  const seed = createDefaultWorkspace();
  seed.containers = Array.from({ length: 30 }, (_, i) => ({
    ...seed.containers[0], id: 'c_' + i, name: '测试容器 ' + i, order: i
  }));
  seed.tabs = seed.containers.flatMap(container => Array.from({ length: 10 }, (_, i) => ({
    ...seed.tabs[0], containerId: container.id, id: container.id + '_tab_' + i, url: 'about:blank'
  })));
  seed.activeContainerId = 'c_29';
  seed.activeTabByContainer = { c_29: 'c_29_tab_7' };
  writeFileSync(join(userDataDir, 'workspace.json'), JSON.stringify(seed));
}

test('Windows cold start paints content before migrating a large workspace', async () => {
  test.skip(process.platform !== 'win32', 'Windows native window startup');
  const userDataDir = createTestUserDataDir('multi-browser-first-paint');
  seedWorkspace(userDataDir);
  const cdpPort = await getFreePort();
  const proc = launchCompiledApp({ cdpPort, userDataDir });
  let browser: Browser | undefined;
  try {
    await waitForCdp(cdpPort, proc);
    browser = await chromium.connectOverCDP('http://127.0.0.1:' + cdpPort);
    const findShell = () => browser?.contexts().flatMap(context => context.pages()).find(page => page.url().startsWith('file:'));
    await expect.poll(() => !!findShell()).toBe(true);
    const shell = findShell()!;
    await expect(shell.locator('.sidebar')).toContainText('测试容器 29', { timeout: 20000 });
    // The first load splits workspace.json into separate files. Compare real timestamps
    // without pausing the renderer or delaying the restore to make the loader visible.
    const paint = await shell.evaluate(() =>
      performance.timeOrigin + performance.getEntriesByName('first-contentful-paint')[0].startTime);
    expect(statSync(join(userDataDir, 'groups.json')).mtimeMs).toBeGreaterThanOrEqual(paint);
    const partitions = () => readdirSync(join(userDataDir, 'Partitions')).sort();
    const state = await shell.evaluate(() => window.multiBrowser.stateGet());
    expect(state.activeContainerId).toBe('c_29');
    expect(state.activeTabByContainer.c_29).toBe('c_29_tab_7');
    expect(state.tabs).toHaveLength(300);
    expect(partitions()).toEqual(['c_29']);
    await shell.evaluate(() => window.multiBrowser.activateContainer('c_11'));
    await expect.poll(partitions).toEqual(['c_11', 'c_29']);
    await shell.evaluate(() => window.multiBrowser.activateContainer('c_29'));
    await closeMainWindow(shell);
    await expect.poll(() => proc.exitCode).toBe(0);
    expect(partitions()).toEqual(['c_11', 'c_29']);
  } finally {
    await browser?.close();
    await killProcessTree(proc);
    await removeTestUserDataDir(userDataDir);
  }
});

test('paints the loader before reading the workspace and recovers from a failed read', async () => {
  const userDataDir = createTestUserDataDir('multi-browser-loading');
  const groupsFile = join(userDataDir, 'groups.json');
  mkdirSync(groupsFile); // A directory in place of the file causes a real disk read error.
  const cdpPort = await getFreePort();
  const proc = launchCompiledApp({ cdpPort, userDataDir });
  let browser: Browser | undefined;
  try {
    await waitForCdp(cdpPort, proc);
    browser = await chromium.connectOverCDP('http://127.0.0.1:' + cdpPort);
    const findShell = () => browser?.contexts().flatMap(context => context.pages()).find(page => page.url().startsWith('file:'));
    await expect.poll(() => !!findShell()).toBe(true);
    const shell = findShell()!;
    await expect(shell.getByRole('alert')).toContainText('工作区加载失败');
    rmdirSync(groupsFile);
    seedWorkspace(userDataDir);

    // Hold the next paint so fast machines also exercise the loading UI.
    const now = Date.now();
    await shell.clock.install({ time: now });
    await shell.clock.pauseAt(now + 1000);
    await shell.getByRole('button', { name: '重新加载' }).click();
    await shell.clock.runFor(16);
    await expect(shell.getByRole('status')).toContainText('正在加载工作区');
    await expect(shell.locator('.startupProgress')).toBeVisible();
    await expect(shell.locator('.sidebar')).toHaveCount(0);
    await shell.screenshot({ path: 'tests/artifacts/startup-loading.png' });
    await shell.getByTitle('关闭', { exact: true }).click();
    await expect(shell.locator('.exitDialog')).toBeVisible();
    await shell.getByRole('button', { name: '取消' }).click();
    await shell.clock.resume();
    await expect(shell.locator('.sidebar')).toContainText('测试容器 29', { timeout: 20000 });
    await expect(shell.locator('.topTab')).toHaveCount(10);
    await expect(shell.locator('.startupState')).toHaveCount(0);
    await closeMainWindow(shell);
  } finally {
    await browser?.close();
    await killProcessTree(proc);
    await removeTestUserDataDir(userDataDir);
  }
});
