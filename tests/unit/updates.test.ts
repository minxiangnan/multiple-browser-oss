import { expect, test, vi } from 'vitest';
import { ReleaseUpdates } from '../../src/main/updates';

const updater = vi.hoisted(() => ({
  on: vi.fn(), setFeedURL: vi.fn(), quitAndInstall: vi.fn(),
  checkForUpdates: vi.fn().mockResolvedValue({ isUpdateAvailable: true, updateInfo: { version: '1.0.2' } }),
  downloadUpdate: vi.fn().mockResolvedValue(['installer.exe'])
}));
vi.mock('electron', () => ({ app: { isPackaged: true, getVersion: () => '1.0.1' } }));
vi.mock('electron-updater', () => ({ default: { autoUpdater: updater } }));

test('requires a completed download and explicit restart before installing once', async () => {
  const platform = process.platform;
  Object.defineProperty(process, 'platform', { value: 'win32' });
  try {
    const updates = new ReleaseUpdates(vi.fn());
    await updates.check();
    expect(updater).toMatchObject({ autoDownload: false, autoInstallOnAppQuit: false });
    updates.install();
    expect(updater.quitAndInstall).not.toHaveBeenCalled();
    await Promise.all([updates.download(), updates.download()]);
    expect(updater.downloadUpdate).toHaveBeenCalledTimes(1);
    expect(updater.quitAndInstall).not.toHaveBeenCalled();
    updates.install();
    updates.install();
    expect(updater.quitAndInstall).toHaveBeenCalledExactlyOnceWith(true, true);
  } finally {
    Object.defineProperty(process, 'platform', { value: platform });
  }
});
