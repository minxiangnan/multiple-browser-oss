import type { DownloadItem, Session } from 'electron';
import { shell } from 'electron';
import { basename, join } from 'node:path';
import type { DownloadItemState } from '../domain/workspace';

interface DownloadManagerOptions {
  getDownloadsDirectory: () => string;
  onUpdated?: (items: DownloadItemState[]) => void;
}

export class DownloadManager {
  private sequence = 0;
  private readonly items = new Map<string, DownloadItemState>();
  private readonly activeItems = new Map<string, DownloadItem>();

  constructor(private readonly options: DownloadManagerOptions) {}

  hasActiveDownload(containerId: string): boolean {
    for (const id of this.activeItems.keys()) {
      if (this.items.get(id)?.containerId === containerId) return true;
    }
    return false;
  }

  list(): DownloadItemState[] {
    return Array.from(this.items.values()).sort((a, b) => b.startedAt - a.startedAt);
  }

  async open(id: string): Promise<{ ok: boolean }> {
    const item = this.items.get(id);
    if (!item || item.state !== 'completed') {
      return { ok: false };
    }
    const errorMessage = await shell.openPath(item.savePath);
    return { ok: errorMessage.length === 0 };
  }

  showInFolder(id: string): { ok: boolean } {
    const item = this.items.get(id);
    if (!item) {
      return { ok: false };
    }
    shell.showItemInFolder(item.savePath);
    return { ok: true };
  }

  cancel(id: string): { ok: boolean } {
    const item = this.activeItems.get(id);
    if (!item) {
      return { ok: false };
    }
    item.cancel();
    return { ok: true };
  }

  watchContainer(id: string, ses: Session): void {
    ses.on('will-download', (_event, item) => this.trackDownload(id, item));
  }

  private trackDownload(containerId: string, item: DownloadItem): void {
    const now = Date.now();
    const filename = normalizeFilename(item.getFilename());
    const savePath = join(this.options.getDownloadsDirectory(), filename);
    const id = `d_${now}_${this.sequence++}`;

    item.setSavePath(savePath);

    const initialState: DownloadItemState = {
      id,
      containerId,
      filename,
      url: item.getURL(),
      savePath,
      state: 'progressing',
      receivedBytes: item.getReceivedBytes(),
      totalBytes: item.getTotalBytes(),
      startedAt: now,
      updatedAt: now
    };

    this.items.set(id, initialState);
    this.activeItems.set(id, item);
    this.emitUpdated();

    item.on('updated', (_event, state) => {
      const current = this.items.get(id);
      if (!current) {
        return;
      }
      this.items.set(id, {
        ...current,
        state: state === 'interrupted' ? 'interrupted' : 'progressing',
        receivedBytes: item.getReceivedBytes(),
        totalBytes: item.getTotalBytes(),
        updatedAt: Date.now()
      });
      this.emitUpdated();
    });

    item.once('done', (_event, state) => {
      const current = this.items.get(id);
      if (!current) {
        return;
      }
      this.items.set(id, {
        ...current,
        state,
        receivedBytes: item.getReceivedBytes(),
        totalBytes: item.getTotalBytes(),
        updatedAt: Date.now()
      });
      this.activeItems.delete(id);
      this.emitUpdated();
    });
  }

  private emitUpdated(): void {
    this.options.onUpdated?.(this.list());
  }
}

function normalizeFilename(filename: string): string {
  const safeBase = basename(filename).replace(/[<>:"/\\|?*\x00-\x1F]/g, '_').trim();
  return safeBase.length > 0 ? safeBase : `download-${Date.now()}`;
}
