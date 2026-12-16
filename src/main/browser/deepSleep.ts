import { app, type WebContents } from 'electron';
import { setTimeout as delay } from 'node:timers/promises';
import { IPC_CHANNELS } from '../../shared/ipcChannels';

export interface SleepingTab {
  history: Required<Electron.RestoreOptions>;
  origin: string;
  storage: [string, string][];
}

// Runs in a separate world. Do not call page-defined functions or read form values into the main process.
function inspectPage(): [string, string][] | 'draft' | null {
  if (document.readyState !== 'complete' || document.querySelector('[aria-busy="true"]')) return null;
  for (const progress of document.querySelectorAll('progress')) {
    if (progress.position < 1) return null;
  }
  for (const media of document.querySelectorAll<HTMLMediaElement>('audio, video')) {
    if (!media.paused && !media.ended) return null;
  }
  for (const field of document.querySelectorAll('input, textarea, select, [contenteditable]')) {
    if (field instanceof HTMLInputElement) {
      if (field.type === 'checkbox' || field.type === 'radio') {
        if (field.checked !== field.defaultChecked) return 'draft';
      } else if (field.type !== 'hidden' && field.value !== field.defaultValue) return 'draft';
    } else if (field instanceof HTMLTextAreaElement) {
      if (field.value !== field.defaultValue) return 'draft';
    } else if (field instanceof HTMLSelectElement) {
      const options = Array.from(field.options);
      const implicitFirst = !field.multiple && !options.some(option => option.defaultSelected);
      if (options.some(option => option.selected !== (option.defaultSelected || (implicitFirst && option.index === 0)))) return 'draft';
    } else if (field instanceof HTMLElement && field.isContentEditable && field.innerText.trim()) return 'draft';
  }
  return Object.keys(sessionStorage).map(key => [key, sessionStorage.getItem(key)!]);
}

function cpuTime(contents: WebContents[]) {
  const pids = new Set(contents.map(page => page.getOSProcessId()));
  return app.getAppMetrics().filter(metric => pids.has(metric.pid))
    .reduce((total, metric) => total + (metric.cpu.cumulativeCPUUsage ?? 0), 0);
}

export async function prepareSleep(contents: WebContents[], stillIdle: () => boolean): Promise<SleepingTab[] | string | null> {
  // Sample only at the sleep boundary, before changing the visibility of any tab.
  const start = cpuTime(contents);
  await delay(1000);
  if (!stillIdle()) return null;
  if (cpuTime(contents) - start > 0.05) return '网页仍在进行计算';
  const partition = contents[0].session;
  if (Object.values(partition.serviceWorkers.getAllRunning()).some(worker => /^https?:/.test(worker.scope))) return '网站后台服务正在运行';
  partition.flushStorageData();
  await partition.cookies.flushStore();
  if (!stillIdle()) return null;
  const snapshots = await Promise.all(contents.map(async page => {
    const url = page.getURL();
    if (!/^https?:\/\//i.test(url)) return null;
    const origin = new URL(url).origin;
    const frame = page.mainFrame;
    const storage: ReturnType<typeof inspectPage> = await page.executeJavaScriptInIsolatedWorld(1001, [
      { code: '(' + inspectPage.toString() + ')()' }
    ]);
    if (!storage || page.mainFrame !== frame || frame.origin !== origin || page.getURL() !== url) return null;
    if (storage === 'draft') return storage;
    const history = { entries: page.navigationHistory.getAllEntries(), index: page.navigationHistory.getActiveIndex() };
    if (history.entries[history.index]?.url !== url) return null;
    return { history, origin, storage };
  }));
  if (snapshots.every(tab => typeof tab === 'object' && tab !== null)) return snapshots;
  return snapshots.includes(null) ? '页面忙碌或暂时无法安全保存' : 'draft';
}

// Bind the one-shot restore to this WebContents and the original top-level origin only.
export function restoreSession(page: WebContents, snapshot: SleepingTab) {
  let storage: SleepingTab['storage'] | undefined = snapshot.storage;
  const origin = snapshot.origin;
  page.ipc.on(IPC_CHANNELS.restoreSession, event => {
    if (storage && event.senderFrame === page.mainFrame && event.senderFrame.origin === origin) {
      event.returnValue = storage;
      storage = undefined;
    } else event.returnValue = null;
  });
}
