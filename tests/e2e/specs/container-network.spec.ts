import { chromium, expect, test, type Browser, type Page } from '@playwright/test';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { createServer } from 'node:http';
import { connect } from 'node:net';
import { join } from 'node:path';
import ssh2 from 'ssh2';
import { getFreePort, killProcessTree, launchCompiledApp, waitForCdp } from '../helpers/launchApp';
import { createTestUserDataDir, removeTestUserDataDir } from '../helpers/userData';
import type { NetworkProfile } from '../../../src/shared/network';

const { Server, utils } = ssh2;

test('routes real browser requests per container and restores encrypted proxy and SSH settings', async () => {
  test.setTimeout(100_000);
  const userDataDir = createTestUserDataDir('multi-browser-network');
  const password = randomUUID();
  const passphrase = randomUUID();
  let forwards = 0;
  let rejectedForwards = 0;
  let ipChecks = 0;
  let ipv4Available = true;
  let rejectConnection = false;
  let rejectExit = false;
  let tokyoRequests = 0;
  const origin = createServer((req, res) => {
    if (req.url?.startsWith('http://')) {
      tokyoRequests++;
      return res.end(req.url.endsWith('/exit-ip-v4') ? 'ip=192.0.2.42\nloc=JP\n' : 'OK');
    }
    if (req.url === '/exit-ip-v4') {
      ipChecks++;
      if (!ipv4Available) return res.writeHead(503).end();
      return res.end('ip=192.0.2.42\nloc=JP\n');
    }
    if (req.url === '/exit-ip') ipChecks++;
    res.end(req.url === '/exit-ip' ? 'ip=2001:db8::42\nloc=JP\n' : 'origin response');
  });
  const proxy = createServer((req, res) => {
    if (rejectConnection) return res.writeHead(503).end();
    if (rejectExit && req.url?.includes('/exit-ip')) return res.writeHead(503).end();
    if (req.headers['proxy-authorization'] !== 'Basic ' + Buffer.from('qa:' + password).toString('base64')) {
      res.writeHead(407, { 'Proxy-Authenticate': 'Basic realm="fixture"' }).end();
    } else if (req.url?.endsWith('/exit-ip-v4')) {
      ipChecks++;
      if (!ipv4Available) return res.writeHead(503).end();
      res.end('ip=203.0.113.42\nloc=SG\n');
    } else if (req.url?.endsWith('/exit-ip')) {
      res.end('ip=2001:db8::99\nloc=DE\n');
    } else { res.end('proxy response'); }
  });
  const originPort = await getFreePort();
  const proxyPort = await getFreePort();
  await new Promise<void>((resolve) => origin.listen(originPort, '127.0.0.1', resolve));
  await new Promise<void>((resolve) => proxy.listen(proxyPort, '127.0.0.1', resolve));
  const host = utils.generateKeyPairSync('ed25519');
  const account = utils.generateKeyPairSync('ed25519', { passphrase, cipher: 'aes256-ctr', rounds: 1 });
  const keyPath = join(userDataDir, 'test-key');
  writeFileSync(keyPath, account.private);
  const userKey = utils.parseKey(account.public);
  const hostPublic = utils.parseKey(host.public);
  if (userKey instanceof Error || hostPublic instanceof Error) throw new Error('Invalid fixture key');
  const fingerprint = 'SHA256:' + createHash('sha256').update(hostPublic.getPublicSSH()).digest('base64').replace(/=+$/, '');
  const ssh = new Server({ hostKeys: [host.private] }, (client) => {
    client.on('error', () => undefined);
    client.on('authentication', (ctx) => {
      if (ctx.username === 'qa' && ctx.method === 'password' && ctx.password === password) ctx.accept();
      else if (ctx.username === 'qa' && ctx.method === 'publickey' && userKey.getPublicSSH().equals(ctx.key.data) &&
        (!ctx.signature || userKey.verify(ctx.blob!, ctx.signature, ctx.hashAlgo))) ctx.accept();
      else ctx.reject();
    });
    client.on('tcpip', (accept, reject, info) => {
      if (info.destIP !== '127.0.0.1' || info.destPort !== originPort) { rejectedForwards++; reject(); return; }
      forwards++;
      const channel = accept();
      const socket = connect(originPort, '127.0.0.1');
      socket.on('error', () => channel.destroy());
      channel.on('error', () => socket.destroy());
      channel.on('close', () => socket.destroy());
      socket.pipe(channel).pipe(socket);
    });
  });
  const sshPort = await getFreePort();
  await new Promise<void>((resolve) => ssh.listen(sshPort, '127.0.0.1', resolve));
  let port = await getFreePort();
  let app = launchCompiledApp({ cdpPort: port, userDataDir, fixtureBaseUrl: 'http://127.0.0.1:' + originPort });
  let browser: Browser | undefined;
  async function shellPage(): Promise<Page> {
    await waitForCdp(port, app);
    browser = await chromium.connectOverCDP('http://127.0.0.1:' + port);
    await expect.poll(() => browser!.contexts().flatMap((ctx) => ctx.pages()).some((p) => p.url().startsWith('file:'))).toBe(true);
    const shell = browser.contexts().flatMap((ctx) => ctx.pages()).find((p) => p.url().startsWith('file:'))!;
    await expect(shell.getByText('Multi Browser')).toBeVisible();
    return shell;
  }
  async function visit(shell: Page, expected: string) {
    const url = 'http://127.0.0.1:' + originPort + '/' + randomUUID();
    await shell.evaluate((target) => window.multiBrowser.navigateActiveTab(target), url);
    await expect.poll(async () => {
      const page = browser!.contexts().flatMap((ctx) => ctx.pages()).find((p) => p.url() === url);
    return page?.locator('body').textContent({ timeout: 500 }).catch(() => '') ?? null;
    }, { message: `expected ${expected} through network route` }).toBe(expected);
    return browser!.contexts().flatMap((ctx) => ctx.pages()).find((page) => page.url() === url)!;
  }
  try {
    let shell = await shellPage();
    const ipButton = shell.getByRole('button', { name: '检测出口 IP' });
    await expect(ipButton).toContainText('192.0.2.42 · 日本');
    expect(ipChecks).toBe(1);
    ipv4Available = false;
    await ipButton.click();
    await expect(ipButton).toContainText('2001:db8::42 · 日本');
    ipv4Available = true;
    ipChecks = 0;
    const admin = (await shell.evaluate(() => window.multiBrowser.stateGet())).activeContainerId!;
    await shell.getByTitle('配置当前容器网络').click();
    const dialog = shell.getByRole('dialog', { name: '网络设置' });
    await expect(dialog.getByRole('combobox', { name: '网络配置' })).toHaveAttribute('data-value', 'system');
    await expect(dialog.locator('input')).toHaveCount(0);
    await dialog.getByRole('button', { name: '网络配置库' }).click();
    const list = shell.getByRole('dialog', { name: '网络配置库' });
    const library = shell.getByRole('dialog', { name: /新增配置|编辑配置/ });
    await list.getByText('新增配置', { exact: true }).click();
    const mode = library.getByRole('combobox', { name: '连接方式' });
    await expect(mode).toHaveText('SSH 隧道');
    await mode.click();
    await mode.press('Escape');
    await expect(mode).toHaveAttribute('aria-expanded', 'false');
    await expect(library).toBeVisible();
    await mode.click();
    await mode.press('ArrowDown');
    await mode.press('Enter');
    await expect(mode).toHaveText('代理服务器');
    await library.getByLabel('配置名称').fill('QA Proxy');
    await library.getByLabel('服务器地址').fill('127.0.0.1');
    await library.getByLabel('端口').fill(String(proxyPort));
    await library.getByLabel('用户名').fill('qa');
    const testConnection = library.getByRole('button', { name: '测试连接' });
    await library.getByLabel('密码', { exact: true }).fill('wrong');
    await testConnection.click();
    await expect(library.getByRole('alert')).toContainText('连接失败');
    await library.getByLabel('密码', { exact: true }).fill(password);
    await testConnection.click();
    await expect(library.getByRole('status')).toContainText('203.0.113.42 · 新加坡');
    expect(await shell.evaluate(async () => (await window.multiBrowser.stateGet()).networkProfiles)).toEqual([]);
    await library.getByRole('button', { name: '保存配置' }).click();
    await expect(list.getByRole('status')).toContainText('已添加配置');
    await expect(list.locator('.profileExit')).toContainText('新加坡');
    await list.getByText('选用').click();
    const profileId = await shell.evaluate(async () => (await window.multiBrowser.stateGet()).networkProfiles[0].id);
    await expect(dialog.getByRole('combobox', { name: '网络配置' })).toHaveAttribute('data-value', profileId);
    await dialog.getByRole('button', { name: '代理检测' }).click();
    await expect(dialog.getByRole('status')).toHaveText(/连接成功 · 耗时 \d+ ms/);
    await expect(dialog.getByRole('status')).toContainText('203.0.113.42 · 新加坡');
    expect(ipChecks).toBe(2);
    ipChecks = 0;
    await expect(shell.locator('.networkStatus')).not.toContainText('QA Proxy');
    await dialog.getByRole('button', { name: '保存并应用' }).click();
    await expect(dialog).toHaveCount(0);
    const status = shell.locator('.networkStatus');
    await expect(status.locator('.networkIcon.http')).toBeVisible();
    await expect(ipButton).toContainText('出口 IP 203.0.113.42');
    expect(ipChecks).toBe(1);
    await shell.evaluate(({ admin, profileId }) => window.multiBrowser.updateNetwork(admin, { profileId }), { admin, profileId });
    expect(await shell.evaluate((id) => window.multiBrowser.networkExitIp(id), admin)).toBe('203.0.113.42 · 新加坡');
    expect(ipChecks).toBe(1);
    await visit(shell, 'proxy response');
    await shell.locator('.containerRow .networkIcon.http').hover();
    const details = shell.getByRole('tooltip');
    await expect(details).toContainText('QA Proxy');
    await expect(details).toContainText('HTTP 代理');
    await expect(details).toContainText(String(proxyPort));
    await expect(details).not.toContainText(password);
    await shell.getByTitle('配置当前容器网络').hover();
    await expect(details).toHaveCount(0);
    await shell.getByTitle('更多', { exact: true }).click();
    await shell.getByRole('menuitem', { name: '网络配置库' }).click();
    await list.getByLabel('搜索配置').fill('absent');
    await expect(list.getByText('没有匹配的配置')).toBeVisible();
    await list.getByLabel('搜索配置').fill('127.0.0.1');
    await expect(list.getByText('删除')).toBeDisabled();
    ipv4Available = false;
    await list.getByRole('button', { name: '测试', exact: true }).click();
    await expect(list.getByRole('status')).toContainText('2001:db8::99 · 德国');
    await expect(list.locator('.profileExit')).toContainText('2001:db8::99');
    ipv4Available = true;
    await list.getByText('编辑').click();
    await expect(library.getByLabel('配置名称')).toHaveValue('QA Proxy');
    await testConnection.click();
    await expect(library.getByRole('status')).toContainText('203.0.113.42 · 新加坡');
    await library.getByRole('button', { name: '保存配置' }).click();
    await expect(list.getByRole('status')).toContainText('已更新配置');
    await expect(list.locator('.profileExit')).toContainText('203.0.113.42');
    await list.getByLabel('关闭网络配置库').click();
    const client = await shell.evaluate(async () => (await window.multiBrowser.createContainer({ groupId: 'g_work', name: 'Direct QA' }))!.activeContainerId!);
    await expect(ipButton).toContainText('192.0.2.42 · 日本');
    expect(ipChecks).toBe(4);
    await shell.getByTitle('配置当前容器网络').click();
    await dialog.getByRole('combobox', { name: '网络配置' }).click();
    await dialog.getByRole('option', { name: /QA Proxy/ }).click();
    await expect(dialog.locator('input')).toHaveCount(0);
    await dialog.getByRole('button', { name: '保存并应用' }).click();
    await expect(dialog).toHaveCount(0);
    await visit(shell, 'proxy response');
    await expect(shell.evaluate((deleteId) => window.multiBrowser.changeNetworkProfile({ deleteId }), profileId)).rejects.toThrow(/容器/);
    expect(readFileSync(join(userDataDir, 'network-profiles.json'), 'utf8')).not.toContain(password);
    await shell.evaluate((id) => window.multiBrowser.updateNetwork(id, { profile: { mode: 'direct' } }), client);
    await expect(shell.locator('.containerRow.isActive .networkIcon')).toHaveCount(0);
    await expect(ipButton).toContainText('192.0.2.42 · 日本');
    ipv4Available = false;
    await ipButton.click();
    await expect(ipButton).toContainText('2001:db8::42 · 日本');
    ipv4Available = true;
    await ipButton.click();
    await expect(ipButton).toContainText('192.0.2.42 · 日本');
    await visit(shell, 'origin response');
    await shell.evaluate((id) => window.multiBrowser.activateContainer(id), admin);
    await expect(ipButton).toContainText('出口 IP 203.0.113.42');
    expect(ipChecks).toBe(9);
    const profile: NetworkProfile = { mode: 'ssh', host: '127.0.0.1', port: sshPort, username: 'qa', auth: 'password', fingerprint };
    const beforeProbe = forwards;
    await shell.evaluate(({ profile, password }) => window.multiBrowser.testNetwork({ profile, secret: password }), { profile, password });
    expect(forwards).toBeGreaterThan(beforeProbe);
    await visit(shell, 'proxy response');
    await expect(shell.evaluate(({ id, profile, password }) => window.multiBrowser.updateNetwork(id, {
      profile: { ...profile, fingerprint: 'SHA256:' + 'A'.repeat(43) }, secret: password
    }), { id: admin, profile, password })).rejects.toThrow();
    await visit(shell, 'proxy response');
    await shell.evaluate(({ id, profile, password }) => window.multiBrowser.updateNetwork(id, { profile, secret: password }), { id: admin, profile, password });
    await expect(status.locator('.networkIcon.ssh')).toBeVisible();
    await expect(ipButton).toContainText('出口 IP 192.0.2.42 · 日本');
    expect(ipChecks).toBe(11);
    const page = await visit(shell, 'origin response');
    const rejectedBefore = rejectedForwards;
    await page.evaluate(async (port) => {
      await fetch(`https://127.0.0.1:${port}/unavailable`, { mode: 'no-cors' }).catch(() => undefined);
    }, await getFreePort());
    expect(rejectedForwards).toBeGreaterThan(rejectedBefore);
    expect(await shell.evaluate((id) => window.multiBrowser.networkStatus(id), admin)).toBeUndefined();
    expect(forwards).toBeGreaterThan(0);
    await shell.getByTitle('更多', { exact: true }).click();
    await shell.getByRole('menuitem', { name: '网络配置库' }).click();
    await list.getByText('SSH 密钥管理').click();
    const keys = shell.getByRole('dialog', { name: 'SSH 密钥管理' });
    await keys.getByLabel('密钥别名').fill('QA Key');
    const chooser = shell.waitForEvent('filechooser');
    await keys.getByRole('button', { name: '选择私钥文件' }).click();
    await (await chooser).setFiles(keyPath);
    await expect(keys.locator('.keyDrop')).toContainText('test-key');
    await keys.getByLabel('私钥口令').fill(passphrase);
    await keys.getByText('导入私钥').click();
    await expect(keys.locator('.keyRow')).toContainText('QA Key');
    await keys.getByText('修改别名').click();
    await keys.getByLabel('新别名').fill('Tokyo SSH');
    await keys.getByText('保存别名').click();
    await expect(keys.locator('.keyRow')).toContainText('Tokyo SSH');
    await keys.getByText('返回配置').click();
    const [key] = await shell.evaluate(() => window.multiBrowser.listSshKeys());
    await list.getByText('新增配置').click();
    await library.getByLabel('配置名称').fill('QA SSH');
    await library.getByRole('combobox', { name: 'SSH 认证' }).click();
    await library.getByRole('option', { name: '账号和私钥' }).click();
    const drag = await shell.context().newCDPSession(shell);
    async function dropKey(selector: string) {
      const target = shell.locator(selector);
      await target.scrollIntoViewIfNeeded();
      const rect = (await target.boundingBox())!;
      for (const type of ['dragEnter', 'dragOver', 'drop'] as const) {
        await drag.send('Input.dispatchDragEvent', {
          type, x: rect.x + rect.width / 2, y: rect.y + rect.height / 2,
          data: { items: [], files: [keyPath], dragOperationsMask: 1 }
        });
        if (type === 'dragOver') await expect(target).toHaveAttribute('data-dragging', 'true');
      }
      await expect(keys.locator('.keyDrop')).toContainText('test-key');
    }
    await library.getByLabel('服务器地址').fill('127.0.0.1');
    await library.getByLabel('端口').fill(String(sshPort));
    await library.getByLabel('用户名').fill('qa');
    await dropKey('.networkLibrary > form .keyDrop');
    await drag.detach();
    await keys.getByLabel('密钥别名').fill('Inline key');
    await keys.getByText('导入并使用').click();
    await expect(keys.getByRole('alert')).toContainText('已导入为「Tokyo SSH」');
    await keys.getByText('使用此密钥').click();
    await expect(keys).toHaveCount(0);
    unlinkSync(keyPath);
    await expect(library.locator('.keyPicker .choiceTrigger')).toContainText('Tokyo SSH');
    await expect(library.getByLabel('服务器地址')).toHaveValue('127.0.0.1');
    expect(await shell.evaluate(() => window.multiBrowser.listSshKeys())).toHaveLength(1);
    await testConnection.click();
    await expect(library.locator('code')).toHaveText(fingerprint);
    await library.getByText('信任并测试').click();
    await expect(library.getByRole('status')).toContainText('连接成功');
    await library.getByText('保存配置').click();
    await expect(list.getByText('QA SSH')).toBeVisible();
    await list.getByLabel('关闭网络配置库').click();
    await shell.evaluate(async ({ admin, client, profileId }) => {
      const saved = (await window.multiBrowser.stateGet()).networkProfiles[1];
      await window.multiBrowser.changeNetworkProfile({ id: profileId, name: 'QA Shared', settings: { profile: saved.profile } });
      await window.multiBrowser.updateNetwork(admin, { profileId });
      await window.multiBrowser.updateNetwork(client, { profileId: saved.id });
    }, { admin, client, profileId });
    await expect(shell.evaluate((id) => window.multiBrowser.removeSshKey(id), key.id)).rejects.toThrow(/更换/);
    const encrypted = readFileSync(join(userDataDir, 'network-secrets', 'ssh-keys.json'), 'utf8');
    expect(encrypted).not.toContain(passphrase);
    expect(encrypted).not.toContain('PRIVATE KEY');
    await visit(shell, 'origin response');
    await shell.evaluate((id) => window.multiBrowser.activateContainer(id), client);
    await visit(shell, 'origin response');
    await expect(ipButton).toContainText('出口 IP 192.0.2.42 · 日本');
    const checksBeforeRestart = ipChecks;
    const state = JSON.stringify(await shell.evaluate(() => window.multiBrowser.stateGet()));
    expect(state).not.toContain(passphrase);
    expect(readFileSync(join(userDataDir, 'containers.json'), 'utf8')).not.toContain(password);
    await browser!.close();
    await killProcessTree(app);
    const profilesPath = join(userDataDir, 'network-profiles.json');
    const profiles = JSON.parse(readFileSync(profilesPath, 'utf8'));
    const legacyPath = join(userDataDir, 'legacy-key');
    writeFileSync(legacyPath, utils.generateKeyPairSync('ed25519').private);
    profiles.push({ id: 'legacy', name: 'Legacy', profile: { ...profile, auth: 'key', keyPath: legacyPath } });
    profiles[0].profile = { ...profile, auth: 'key', keyPath };
    writeFileSync(profilesPath, JSON.stringify(profiles));
    port = await getFreePort();
    app = launchCompiledApp({ cdpPort: port, userDataDir, fixtureBaseUrl: 'http://127.0.0.1:' + originPort });
    shell = await shellPage();
    await expect(shell.locator('.exitIp')).toContainText('出口 IP 192.0.2.42 · 日本');
    expect(ipChecks).toBe(checksBeforeRestart);
    const migrated = await shell.evaluate(() => window.multiBrowser.stateGet());
    expect(migrated.networkProfiles[2].profile).toMatchObject({ keyId: expect.any(String) });
    unlinkSync(legacyPath);
    await expect(shell.locator('.containerRow .networkIcon.broken')).toHaveCount(1);
    expect(await shell.evaluate((id) => window.multiBrowser.networkStatus(id), admin)).toContain('私钥不可用');
    await shell.evaluate(({ profileId, saved }) => window.multiBrowser.changeNetworkProfile({
      id: profileId, name: 'QA Shared', settings: { profile: saved }
    }), { profileId, saved: migrated.networkProfiles[1].profile });
    await expect(shell.locator('.networkIcon.broken')).toHaveCount(0);
    await shell.evaluate(() => window.multiBrowser.changeNetworkProfile({ deleteId: 'legacy' }));
    const migratedKey = (await shell.evaluate(() => window.multiBrowser.listSshKeys())).find((item) => item.id !== key.id)!;
    await shell.evaluate((id) => window.multiBrowser.removeSshKey(id), migratedKey.id);
    await expect(shell.getByTitle('配置当前容器网络')).toContainText('QA SSH');
    await expect(shell.locator('.containerRow .networkIcon.ssh')).toHaveCount(2);
    const activeRow = shell.locator('.containerRow.isActive');
    const icon = activeRow.locator('.networkIcon.ssh');
    const iconBounds = (await icon.boundingBox())!;
    expect(iconBounds.x).toBeGreaterThanOrEqual((await activeRow.boundingBox())!.x);
    expect(iconBounds.x + iconBounds.width).toBeLessThan((await activeRow.locator('.colorStrip').boundingBox())!.x);
    await icon.hover();
    const sshDetails = shell.getByRole('tooltip');
    await expect(sshDetails).toContainText('QA SSH');
    await expect(sshDetails).toContainText('密钥库私钥');
    await expect(sshDetails).toContainText('127.0.0.1');
    await expect(sshDetails).toContainText(String(sshPort));
    await expect(sshDetails).not.toContainText(passphrase);
    expect(readFileSync(join(userDataDir, 'network-profiles.json'), 'utf8')).not.toContain('keyPath');
    await shell.getByTitle('配置当前容器网络').click();
    const restoredDialog = shell.getByRole('dialog', { name: '网络设置' });
    await expect(restoredDialog.getByText(/线路恢复失败/)).toHaveCount(0);
    await restoredDialog.getByRole('button', { name: '代理检测' }).click();
    await expect(restoredDialog.getByRole('status')).toContainText('192.0.2.42 · 日本');
    ipv4Available = false;
    await restoredDialog.getByRole('button', { name: '代理检测' }).click();
    await expect(restoredDialog.getByRole('status')).toContainText('2001:db8::42 · 日本');
    ipv4Available = true;
    await restoredDialog.getByRole('button', { name: '取消' }).click();
    const before = forwards;
    await visit(shell, 'origin response');
    expect(forwards).toBeGreaterThan(before);
    // The inactive container was repaired without opening it. Its first visit must
    // already use the replacement tunnel, even when navigation follows immediately.
    const beforeFirstVisit = forwards;
    await shell.evaluate(id => window.multiBrowser.activateContainer(id), admin);
    await visit(shell, 'origin response');
    expect(forwards).toBeGreaterThan(beforeFirstVisit);
    await shell.evaluate(id => window.multiBrowser.activateContainer(id), client);
    await shell.evaluate(async ({ admin, client, profileId }) => {
      for (const id of [admin, client]) await window.multiBrowser.updateNetwork(id, { profile: { mode: 'direct' } });
      await window.multiBrowser.changeNetworkProfile({ deleteId: profileId });
    }, { admin, client, profileId });
    await shell.getByTitle('更多', { exact: true }).click();
    await shell.getByRole('menuitem', { name: '网络配置库' }).click();
    const restoredList = shell.getByRole('dialog', { name: '网络配置库' });
    const remove = restoredList.getByRole('button', { name: '删除', exact: true });
    await remove.click();
    await restoredList.getByText('取消').click();
    await remove.click();
    await restoredList.getByText('确认删除').click();
    await expect(restoredList.getByText(/暂无配置/)).toBeVisible();
    const batch = restoredList.getByRole('button', { name: '批量检测' });
    await expect(batch).toBeDisabled();
    await shell.evaluate(async ({ proxyPort, originPort, password }) => {
      for (const [name, port] of [['Tokyo', originPort], ['Singapore', proxyPort]] as const) {
        await window.multiBrowser.changeNetworkProfile({ name, settings: {
          profile: { mode: 'proxy', protocol: 'http', host: '127.0.0.1', port, username: 'qa' }, secret: password
        }});
      }
    }, { proxyPort, originPort, password });
    const singapore = restoredList.getByRole('group', { name: 'Singapore' });
    const tokyo = restoredList.getByRole('group', { name: 'Tokyo' });
    rejectConnection = true;
    await batch.click();
    await expect(restoredList.getByRole('status')).toContainText('成功 1 · 失败 1');
    await expect(singapore).toHaveAttribute('data-failed', 'true');
    await expect(tokyo.locator('.profileLatency')).toHaveText(/\d+ ms/);
    const tokyoBeforeRetry = tokyoRequests;
    await restoredList.screenshot({ path: 'tests/artifacts/batch-check.png' });
    rejectConnection = false;
    rejectExit = true;
    const retry = singapore.getByRole('button', { name: '重试' });
    await retry.click();
    await expect(singapore).toContainText('出口 IP 获取失败');
    rejectExit = false;
    await retry.click();
    await expect(singapore).toContainText('203.0.113.42');
    await expect(singapore).toContainText('新加坡');
    await expect(singapore.locator('.profileLatency')).toHaveText(/\d+ ms/);
    await expect(singapore).toHaveAttribute('data-failed', 'false');
    expect(tokyoRequests).toBe(tokyoBeforeRetry);
    await shell.evaluate(async () => {
      for (const item of (await window.multiBrowser.stateGet()).networkProfiles) {
        await window.multiBrowser.changeNetworkProfile({ deleteId: item.id });
      }
    });
    await restoredList.getByLabel('关闭网络配置库').click();
    expect(await shell.evaluate((id) => window.multiBrowser.removeSshKey(id), key.id)).toEqual([]);
    const closedPort = await getFreePort();
    await shell.evaluate(({ client, closedPort }) => window.multiBrowser.updateNetwork(client, {
      profile: { mode: 'proxy', protocol: 'http', host: '127.0.0.1', port: closedPort, username: '' }
    }), { client, closedPort });
    await shell.evaluate((port) => window.multiBrowser.navigateActiveTab(`http://127.0.0.1:${port}/test`), originPort);
    await expect(shell.locator('.networkStatus')).toContainText('代理异常');
    await shell.locator('.containerRow.isActive .networkIcon.broken').click();
    await expect(restoredDialog.getByRole('alert')).toContainText('代理连接失败');
    await restoredDialog.getByRole('button', { name: '代理检测' }).click();
    await expect(restoredDialog.getByRole('alert')).toContainText('检测失败');
    await restoredDialog.getByRole('combobox', { name: '网络配置' }).click();
    await restoredDialog.getByRole('option', { name: '直连' }).click();
    await expect(restoredDialog.getByRole('alert')).toHaveCount(0);
    await expect(restoredDialog.getByRole('button', { name: '代理检测' })).toHaveCount(0);
    await restoredDialog.getByText('保存并应用').click();
    await expect(shell.locator('.networkStatus')).toContainText('直连');
    await shell.evaluate(async () => {
      for (let i = 0; i < 14; i++) {
        await window.multiBrowser.changeNetworkProfile({
          name: `QA ${i}`,
          settings: { profile: { mode: 'proxy', protocol: 'http', host: '127.0.0.1', port: 8000 + i, username: '' } }
        });
      }
    });
    await shell.getByTitle('配置当前容器网络').click();
    const choices = restoredDialog.getByRole('combobox', { name: '网络配置' });
    await choices.click();
    await choices.press('End');
    await expect(restoredDialog.getByRole('option').last()).toBeInViewport();
    await choices.press('Escape');
    await restoredDialog.getByText('取消').click();
    const exit = shell.locator('.exitDialog');
    await shell.locator('button.closeButton').click();
    await expect(exit.getByText('取消')).toBeFocused();
    await shell.keyboard.press('Escape');
    await expect(exit).toBeHidden();
    await shell.evaluate(() => window.multiBrowser.closeWindow());
    await expect(exit).toBeVisible();
    await shell.keyboard.press('Enter');
    await expect(exit).toBeHidden();
    await shell.locator('button.closeButton').click();
    await exit.getByText('确认关闭').click();
    if (process.platform !== 'darwin') await expect.poll(() => app.exitCode).toBe(0);
  } finally {
    await browser?.close().catch(() => undefined);
    await killProcessTree(app);
    ssh.close(); proxy.closeAllConnections(); proxy.close(); origin.closeAllConnections(); origin.close();
    await removeTestUserDataDir(userDataDir);
  }
});
