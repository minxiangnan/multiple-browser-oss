import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

function derive(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, 32, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 },
      (error, key) => error ? reject(error) : resolve(key));
  });
}

export class StartupPassword {
  private readonly path: string;
  private busy = false;
  private failures = 0;
  private retryAt = 0;

  constructor(userData: string) {
    this.path = join(userData, 'startup-password.json');
  }

  private read(): { salt: Buffer; hash: Buffer } | null {
    try {
      const record = JSON.parse(readFileSync(this.path, 'utf8'));
      if (record.version !== 1 || !/^[a-f0-9]{32}$/.test(record.salt) || !/^[a-f0-9]{64}$/.test(record.hash)) {
        throw new Error('Invalid password record');
      }
      return { salt: Buffer.from(record.salt, 'hex'), hash: Buffer.from(record.hash, 'hex') };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw new Error('启动密码文件无法读取，请检查数据目录或从备份恢复。');
    }
  }

  get enabled(): boolean {
    try { return this.read() !== null; }
    catch { return true; } // A damaged record must never open the workspace.
  }

  // Only the main process calls this method. Omitted replacement verifies, null removes.
  async verify(current: string, replacement?: string | null): Promise<string | null> {
    if (this.busy) return '正在验证，请稍候。';
    const wait = Math.ceil((this.retryAt - Date.now()) / 1000);
    if (wait > 0) return '请在 ' + wait + ' 秒后重试。';
    this.busy = true;
    try {
      const record = this.read();
      if (!record && typeof replacement !== 'string') return '未找到启动密码，请重新打开应用。';
      if (record) {
        if (typeof current !== 'string' || !current) return '请输入当前密码。';
        if (!timingSafeEqual(record.hash, await derive(current, record.salt))) {
          if (++this.failures >= 5) {
            this.retryAt = Date.now() + 5000;
            return '密码错误次数过多，请在 5 秒后重试。';
          }
          return '密码不正确，请重新输入。';
        }
      }
      this.failures = 0;
      if (replacement === null) {
        unlinkSync(this.path);
      } else if (replacement !== undefined) {
        if (typeof replacement !== 'string' || !replacement.trim()) return '新密码不能为空。';
        const salt = randomBytes(16);
        const hash = await derive(replacement, salt);
        const data = { version: 1, salt: salt.toString('hex'), hash: hash.toString('hex') };
        writeFileSync(this.path + '.tmp', JSON.stringify(data), { mode: 0o600, flush: true });
        renameSync(this.path + '.tmp', this.path);
      }
      return null;
    } catch {
      return '无法读取或保存启动密码，请检查数据目录或从备份恢复。';
    } finally {
      this.busy = false;
    }
  }
}
