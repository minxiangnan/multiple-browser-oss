import { app } from 'electron';
import type { AppUpdater } from 'electron-updater';
import type { UpdateStatus } from '../shared/update';

export class ReleaseUpdates {
  private updater?: AppUpdater;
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
    this.schedule(15_000);
  }

  private schedule(delay: number) {
    this.timer = setTimeout(() => {
      this.schedule(6 * 60 * 60 * 1000);
      void this.check();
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
      this.publish({ phase: 'error', message: '请使用 Windows 或 macOS 安装版检查更新。' });
      return;
    }
    this.publish({ phase: 'checking' });
    try {
      this.updater ??= await this.configure();
      const result = await this.updater.checkForUpdates();
      if (!result) return this.fail();
      if (!result.isUpdateAvailable) return this.publish({ phase: 'latest' });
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
      await this.updater.downloadUpdate();
      this.publish({ phase: 'ready', version });
    } catch {
      this.publish({ phase: 'available', version, message: '下载或校验失败，请重试。' });
    }
  }

  install() {
    if (!this.updater || this.state.phase !== 'ready') return;
    this.publish({ ...this.state, phase: 'installing' });
    try {
      this.updater.quitAndInstall(true, true);
    } catch {
      this.fail();
    }
  }
}
