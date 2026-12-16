import { ipcRenderer } from 'electron';
import type { IPC_CHANNELS } from '../shared/ipcChannels';
import { getBrowserCommand } from '../shared/browserShortcuts';

const DEVTOOLS_CONTENT_SHORTCUT_CHANNEL = 'devtools:contentShortcut' satisfies (typeof IPC_CHANNELS)['devtoolsContentShortcut'];
const commandChannel = 'content:browserCommand' satisfies (typeof IPC_CHANNELS)['contentBrowserCommand'];

// Restore before the site's first script reads sessionStorage. No credentials in process arguments.
if (process.argv.includes('--mb-restore-session') && /^https?:$/.test(location.protocol)) {
  const channel = 'content:restoreSession' satisfies (typeof IPC_CHANNELS)['restoreSession'];
  const entries: [string, string][] | null = ipcRenderer.sendSync(channel);
  for (const [key, value] of entries ?? []) sessionStorage.setItem(key, value);
}

window.addEventListener(
  'keydown',
  (event) => {
    if (!event.isTrusted || event.isComposing) return;
    if (event.key !== 'F12') {
      const command = getBrowserCommand(event, process.platform === 'darwin');
      if (command) {
        event.preventDefault();
        event.stopImmediatePropagation();
        ipcRenderer.send(commandChannel, command);
      }
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    ipcRenderer.send(DEVTOOLS_CONTENT_SHORTCUT_CHANNEL);
  },
  true
);
