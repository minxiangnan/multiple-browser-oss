import { chromium, expect, test } from '@playwright/test';
import { createHash } from 'node:crypto';
import { cpSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { basename, dirname, join } from 'node:path';
import { closeMainWindow, getCompiledAppExePath, getFreePort, killProcessTree, launchProductionCompiledApp, waitForCdp } from '../helpers/launchApp';
import { createTestUserDataDir, removeTestUserDataDir } from '../helpers/userData';

test('offers restart only after a verified on-demand download', async () => {
  test.skip(process.platform !== 'win32', 'NSIS updates');
  test.setTimeout(90000);
  const root = createTestUserDataDir('multi-browser-update');
  const exe = getCompiledAppExePath();
  const copy = join(root, 'app');
  const payload = Buffer.alloc(65536, 1);
  const sha512 = createHash('sha512').update(payload).digest('base64');
  const file = { url: 'fixture.exe', sha512, size: payload.length };
  let downloads = 0;
  const server = createServer((request, response) => {
    if (request.url?.startsWith('/latest.yml')) {
      response.end(JSON.stringify({ version: '9.0.0', files: [file], path: file.url, sha512, releaseDate: new Date().toISOString() }));
    } else if (request.url?.startsWith('/fixture.exe')) {
      downloads++;
      response.writeHead(200, { 'Content-Length': payload.length });
      const bytes = downloads === 1 ? Buffer.alloc(payload.length) : payload;
      response.write(bytes.subarray(0, 1024));
      setTimeout(() => response.end(bytes.subarray(1024)), 1200);
    } else response.writeHead(404).end();
  });
  const port = await getFreePort();
  await new Promise<void>(resolve => server.listen(port, '127.0.0.1', resolve));
  let proc: ReturnType<typeof launchProductionCompiledApp> | undefined;
  try {
    cpSync(dirname(exe), copy, { recursive: true });
    writeFileSync(join(copy, 'resources', 'app-update.yml'), JSON.stringify({
      provider: 'generic', url: 'http://127.0.0.1:' + port, updaterCacheDirName: 'fixture-updates'
    }));
    const cdpPort = await getFreePort();
    proc = launchProductionCompiledApp({ cdpPort, exePath: join(copy, basename(exe)), userDataDir: join(root, 'profile'),
      extraEnv: { LOCALAPPDATA: root, MB_UPDATE_TOKEN: '' } });
    await waitForCdp(cdpPort, proc);
    const browser = await chromium.connectOverCDP('http://127.0.0.1:' + cdpPort);
    const findShell = () => browser.contexts().flatMap(context => context.pages()).find(page => page.url().startsWith('file:'));
    await expect.poll(() => !!findShell()).toBe(true);
    const shell = findShell()!;
    const button = shell.locator('.releaseButton');
    await expect(button).toHaveText('更新', { timeout: 30000 });
    expect(downloads).toBe(0);
    await button.click();
    await expect(button).toHaveText(/下载中/);
    await expect(button).toHaveText('重试下载');
    await button.click();
    await expect(button).toHaveText('重启更新');
    expect(downloads).toBe(2);
    await button.click();
    await shell.getByRole('button', { name: '稍后' }).click();
    await shell.getByTitle('更多', { exact: true }).click();
    await shell.getByRole('menuitem', { name: '检查更新' }).click();
    await expect(shell.getByRole('heading', { name: '版本 9.0.0 已下载' })).toBeVisible();
    await shell.keyboard.press('Escape');
    await closeMainWindow(shell);
    await browser.close();
  } finally {
    server.close();
    if (proc) await killProcessTree(proc);
    await removeTestUserDataDir(root);
  }
});
