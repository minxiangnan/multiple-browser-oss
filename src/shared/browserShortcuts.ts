export type BrowserCommand = 'address' | 'searchContainers' | 'newTab' | 'closeTab' | 'reload' | 'back' | 'forward' | 'bookmark' | 'devtools';

interface ShortcutKeys {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}

export function getBrowserCommand(event: ShortcutKeys, isMac: boolean): BrowserCommand | undefined {
  const key = event.key.toLowerCase();
  const primary = isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  if (primary && key === 'i' && (isMac ? event.altKey && !event.shiftKey : event.shiftKey && !event.altKey)) return 'devtools';
  if (event.shiftKey) return;
  if (event.altKey && !event.ctrlKey && !event.metaKey) {
    if (key === 'arrowleft') return 'back';
    if (key === 'arrowright') return 'forward';
  }
  if (!primary || event.altKey) return;
  switch (key) {
    case 'l': return 'address';
    case 'f': return 'searchContainers';
    case 't': return 'newTab';
    case 'w': return 'closeTab';
    case 'r': return 'reload';
    case 'd': return 'bookmark';
    case '[': return isMac ? 'back' : undefined;
    case ']': return isMac ? 'forward' : undefined;
  }
}
