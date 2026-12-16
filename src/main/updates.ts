import { app } from 'electron';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { copyFile, mkdtemp, unlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { AppUpdater } from 'electron-updater';
import type { UpdateStatus } from '../shared/update';

export class ReleaseUpdates {
  private updater?: AppUpdater;
  private readonly portable = process.platform === 'win32' && !!process.resourcesPath &&
    existsSync(join(process.resourcesPath, 'portable.version'));
  private zip?: string;
  private checksum?: string;
  private timer?: NodeJS.Timeout;
  private state: UpdateStatus = { current: app.getVersion(), phase: 'idle' };

  constructor(private readonly notify: (status: UpdateStatus) => void) {}

  get status() { return this.state; }

  private publish(change: Omit<UpdateStatus, 'current'>) {
    this.state = { current: app.getVersion(), ...change };
    this.notify(this.state);
  }

  start() {
    if (!app.isPackaged || process.env.MB_E2E === '1' || this.timer) return;
    const failure = join(dirname(process.execPath), '.mb-update-error');
    if (this.portable && existsSync(failure)) {
      void unlink(failure).catch(() => undefined);
      this.publish({ phase: 'error', rollback: true, message: '更新失败，已恢复旧版本。请关闭占用程序文件的其他进程后重试。' });
    }
    this.schedule(15_000);
  }

  private schedule(delay: number) {
    this.timer = setTimeout(() => {
      this.schedule(6 * 60 * 60 * 1000);
      if (!this.state.rollback) void this.check();
    }, delay);
    this.timer.unref();
  }

  stop() {
    clearTimeout(this.timer);
    this.timer = undefined;
  }

  private async configure() {
    const { default: updaterModule } = await import('electron-updater');
    const updater = updaterModule.autoUpdater;
    updater.logger = null;
    if (this.portable) updater.channel = 'portable';
    updater.allowDowngrade = false;
    updater.allowPrerelease = false;
    updater.autoDownload = false;
    updater.autoInstallOnAppQuit = false;
    updater.disableDifferentialDownload = true;
    updater.on('error', () => {
      if (this.state.phase === 'installing') this.fail();
    });
    updater.on('download-progress', progress => {
      const percent = Math.max(0, Math.min(100, Math.floor(progress.percent)));
      if (this.state.phase === 'downloading' && percent !== this.state.percent) {
        this.publish({ ...this.state, percent });
      }
    });
    return updater;
  }

  private fail() {
    const message = this.state.phase === 'installing' ? '安装失败，请重新检查更新或手动覆盖安装。'
      : '无法读取 GitHub 正式版，请检查网络和 Release 附件。';
    this.publish({ phase: 'error', message });
  }

  async check() {
    if (!['idle', 'latest', 'error'].includes(this.state.phase)) return;
    if (!app.isPackaged || !['win32', 'darwin'].includes(process.platform)) {
      this.publish({ phase: 'error', message: '请使用 Windows 或 macOS 发布版检查更新。' });
      return;
    }
    this.publish({ phase: 'checking' });
    try {
      this.updater ??= await this.configure();
      const updater = this.updater;
      const result = await updater.checkForUpdates().catch(async error => {
        if (!this.portable || error.code !== 'ERR_UPDATER_CHANNEL_FILE_NOT_FOUND') throw error;
        try {
          updater.channel = 'latest';
          updater.allowDowngrade = false;
          const release = await updater.checkForUpdates();
          if (release?.isUpdateAvailable) throw error;
          return release;
        } finally {
          updater.channel = 'portable';
          updater.allowDowngrade = false;
        }
      });
      if (!result) return this.fail();
      if (!result.isUpdateAvailable) return this.publish({ phase: 'latest' });
      if (this.portable) {
        const { files, version } = result.updateInfo;
        if (!/^[0-9]+[.][0-9]+[.][0-9]+$/.test(version) || files.length !== 1 ||
            files[0].url !== 'Multi-Browser-Portable-' + version + '-x64.zip' || !files[0].sha512) return this.fail();
        this.checksum = files[0].sha512;
      }
      this.publish({ phase: 'available', version: result.updateInfo.version });
    } catch {
      this.fail();
    }
  }

  async download() {
    if (!this.updater || this.state.phase !== 'available') return;
    const version = this.state.version;
    this.publish({ phase: 'downloading', version, percent: 0 });
    try {
      const [file] = await this.updater.downloadUpdate();
      if (!file || (this.portable && !file.endsWith('.zip'))) throw new Error('Unexpected update file');
      if (this.portable) this.zip = file;
      this.publish({ phase: 'ready', version });
    } catch {
      this.publish({ phase: 'available', version, message: '下载或校验失败，请重试。' });
    }
  }

  async install() {
    if (!this.updater || this.state.phase !== 'ready') return;
    this.publish({ ...this.state, phase: 'installing' });
    try {
      if (this.portable) await this.replacePortable();
      else this.updater.quitAndInstall(true, true);
    } catch {
      this.fail();
    }
  }

  private async replacePortable() {
    if (!this.zip || !this.checksum || !this.state.version) throw new Error('Missing ZIP');
    const staging = await mkdtemp(join(app.getPath('temp'), 'mb-portable-'));
    const helper = join(staging, 'PortableUpdate.exe');
    await copyFile(join(process.resourcesPath, 'PortableUpdate.exe'), helper);
    const child = spawn(helper, [dirname(process.execPath), app.getPath('userData'), String(process.pid),
      this.zip, this.checksum, this.state.version], { detached: true, windowsHide: true, cwd: staging, stdio: ['pipe', 'pipe', 'ignore'] });
    await new Promise<void>((resolve, reject) => {
      child.once('error', reject);
      child.stdin.once('error', reject);
      child.once('exit', () => reject(new Error('ZIP extraction failed')));
      child.stdout.once('data', data => {
        if (data.toString().trim() !== 'READY') return reject(new Error('Unexpected updater response'));
        child.stdin.end('APPLY\n', resolve);
      });
    });
    child.unref();
    setImmediate(() => app.quit());
  }
}
