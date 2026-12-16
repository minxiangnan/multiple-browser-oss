import { chromium, expect, test, type Browser, type Page } from '@playwright/test';
import type { ChildProcess } from 'node:child_process';
import { startFixtureServer } from '../fixtures/server';
import { closeMainWindow, getFreePort, killProcessTree, launchCompiledApp, waitForCdp } from '../helpers/launchApp';
import { createTestUserDataDir, removeTestUserDataDir } from '../helpers/userData';

test.use({ trace: 'off', video: 'off' });

test('requires the startup password before restoring container sessions across restarts', async () => {
  test.setTimeout(120_000);
  const userDataDir = createTestUserDataDir('multi-browser-password');
  const fixture = await startFixtureServer();
  let proc!: ChildProcess;
  let browser!: Browser;
  const pages = () => browser.contexts().flatMap(context => context.pages()).filter(page => !page.isClosed());
  async function findPage(prefix: string, previous?: Page) {
    const find = () => pages().find(page => page !== previous && page.url().startsWith(prefix));
    await expect.poll(() => !!find(), { timeout: 15000 }).toBe(true);
    return find()!;
  }
  async function launch() {
    const cdpPort = await getFreePort();
    proc = launchCompiledApp({ cdpPort, userDataDir, fixtureBaseUrl: fixture.baseUrl });
    await waitForCdp(cdpPort, proc);
    browser = await chromium.connectOverCDP('http://127.0.0.1:' + cdpPort);
    return findPage('file:');
  }
  async function stop() {
    if (process.platform !== 'darwin') await expect.poll(() => proc.exitCode).toBe(0);
    await browser.close();
    await killProcessTree(proc);
  }
  async function settings(shell: Page) {
    await shell.getByTitle('更多', { exact: true }).click();
    await shell.getByRole('menuitem', { name: '启动密码' }).click();
    await expect(shell.locator('#next')).toBeEditable();
  }
  async function unlock(wrong: string, correct: string) {
    const lock = await launch();
    await expect(lock.getByRole('heading', { name: '解锁工作区' })).toBeVisible();
    expect(await lock.evaluate(() => typeof window.multiBrowser)).toBe('undefined');
    await lock.screenshot({ path: 'tests/artifacts/startup-lock.png' });
    const password = lock.getByLabel('启动密码', { exact: true });
    await password.fill(wrong);
    await password.press('Enter');
    await expect(lock.getByRole('alert')).toContainText('不正确');
    expect(pages().some(page => /^https?:/.test(page.url()))).toBe(false);
    await password.fill(correct);
    await password.press('Enter');
    const shell = await findPage('file:', lock);
    await expect(shell.locator('.sidebar')).toContainText('保密容器');
    const site = await findPage(fixture.baseUrl + '/whoami');
    await expect(site.locator('#cookie-user')).toHaveText('protected');
    await expect(site.locator('#local-user')).toHaveText('protected');
    return shell;
  }
  try {
    let shell = await launch();
    await expect(shell.locator('.sidebar')).toBeVisible();
    await shell.evaluate(async base => {
      await window.multiBrowser.createContainer({ groupId: 'g_work', name: '保密容器', color: '#2563eb' });
      await window.multiBrowser.navigateActiveTab(base + '/login?user=protected');
    }, fixture.baseUrl);
    await expect((await findPage(fixture.baseUrl + '/login')).locator('#user')).toHaveText('protected');
    await shell.evaluate(url => window.multiBrowser.navigateActiveTab(url), fixture.baseUrl + '/whoami');
    await expect((await findPage(fixture.baseUrl + '/whoami')).locator('#cookie-user')).toHaveText('protected');
    await settings(shell);
    await shell.locator('.passwordDialog').screenshot({ path: 'tests/artifacts/startup-settings.png' });
    await shell.keyboard.press('Escape');
    await expect(shell.locator('.passwordDialog')).toHaveCount(0);
    expect(await shell.evaluate(() => window.multiBrowser.passwordEnabled())).toBe(false);
    await settings(shell);
    await shell.locator('#next').fill('original');
    await shell.locator('#repeat').fill('different');
    await shell.getByRole('button', { name: '设置密码' }).click();
    await expect(shell.locator('.passwordError')).toContainText('不一致');
    await shell.locator('#repeat').fill('original');
    await shell.locator('#repeat').press('Enter');
    await shell.getByRole('button', { name: '完成', exact: true }).click();
    await closeMainWindow(shell);
    await stop();

    const lock = await launch();
    await expect(lock.getByLabel('启动密码', { exact: true })).toBeFocused();
    const duplicate = launchCompiledApp({ cdpPort: await getFreePort(), userDataDir });
    try {
      await expect.poll(() => duplicate.exitCode).toBe(0);
      await lock.keyboard.press('F12');
      expect(pages().map(page => page.url())).toEqual([lock.url()]);
      await expect(lock.getByRole('heading', { name: '解锁工作区' })).toBeVisible();
    } finally {
      await killProcessTree(duplicate);
    }
    await lock.getByRole('button', { name: '关闭', exact: true }).click().catch(error => {
      if (!lock.isClosed()) throw error;
    });
    await stop();
    shell = await unlock('wrong', 'original');
    await settings(shell);
    await shell.locator('#current').fill('wrong');
    await shell.locator('#next').fill('updated');
    await shell.locator('#repeat').fill('updated');
    await shell.getByRole('button', { name: '修改密码' }).click();
    await expect(shell.locator('.passwordError')).toContainText('不正确');
    await shell.locator('#current').fill('original');
    await shell.getByRole('button', { name: '修改密码' }).click();
    await shell.getByRole('button', { name: '完成', exact: true }).click();
    await closeMainWindow(shell);
    await stop();

    shell = await unlock('original', 'updated');
    await settings(shell);
    await shell.getByRole('button', { name: '关闭启动密码' }).click();
    await shell.locator('#current').fill('original');
    await shell.locator('.passwordDialog').getByRole('button', { name: '确认关闭' }).click();
    await expect(shell.locator('.passwordError')).toContainText('不正确');
    await shell.locator('#current').fill('updated');
    await shell.locator('.passwordDialog').getByRole('button', { name: '确认关闭' }).click();
    await shell.getByRole('button', { name: '完成', exact: true }).click();
    await closeMainWindow(shell);
    await stop();

    shell = await launch();
    await expect(shell.locator('.sidebar')).toContainText('保密容器');
    await closeMainWindow(shell);
    await stop();
  } finally {
    await browser?.close();
    if (proc) await killProcessTree(proc);
    await fixture.close();
    await removeTestUserDataDir(userDataDir);
  }
});
