import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StartupPassword } from '../../src/main/stores/StartupPassword';

describe('startup password', () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'mb-password-')); });
  afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

  it('persists only a salted verifier and requires the current password to change or remove it', async () => {
    const initial = new StartupPassword(dir);
    expect(initial.enabled).toBe(false);
    expect(await initial.verify('', '  ')).toContain('不能为空');
    expect(await initial.verify('', '我的启动密码')).toBeNull();
    const record = readFileSync(join(dir, 'startup-password.json'), 'utf8');
    expect(record).not.toContain('我的启动密码');
    const restarted = new StartupPassword(dir);
    expect(restarted.enabled).toBe(true);
    expect(await restarted.verify('wrong', 'replacement')).toContain('不正确');
    expect(await restarted.verify('wrong', null)).toContain('不正确');
    expect(await restarted.verify('我的启动密码', 'new')).toBeNull();
    expect(await restarted.verify('我的启动密码')).toContain('不正确');
    expect(await restarted.verify('new')).toBeNull();
    expect(await restarted.verify('new', null)).toBeNull();
    expect(new StartupPassword(dir).enabled).toBe(false);
  }, 15000);

  it('keeps a damaged record locked and refuses to overwrite it', async () => {
    writeFileSync(join(dir, 'startup-password.json'), '{}');
    const password = new StartupPassword(dir);
    expect(password.enabled).toBe(true);
    expect(await password.verify('anything')).toContain('无法读取');
    expect(await password.verify('', 'replace')).toContain('无法读取');
  });

  it('serializes concurrent requests and slows down repeated failures', async () => {
    const password = new StartupPassword(dir);
    const setting = password.verify('', 'test');
    expect(await password.verify('', 'other')).toContain('稍候');
    expect(await setting).toBeNull();
    for (let i = 0; i < 5; i++) await password.verify('wrong');
    expect(await password.verify('test')).toContain('秒后重试');
  }, 15000);
});
