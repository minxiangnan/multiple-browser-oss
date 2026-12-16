import { expect, it } from 'vitest';
import { getBrowserCommand } from '../../src/shared/browserShortcuts';

it('uses native Mac shortcuts and leaves Ctrl-only editing keys to the page', () => {
  const command = { key: 'l', ctrlKey: false, metaKey: true, altKey: false, shiftKey: false };
  expect(getBrowserCommand(command, true)).toBe('address');
  expect(getBrowserCommand({ ...command, key: '[' }, true)).toBe('back');
  expect(getBrowserCommand({ ...command, key: 'i', altKey: true }, true)).toBe('devtools');
  expect(getBrowserCommand({ ...command, metaKey: false, ctrlKey: true }, true)).toBeUndefined();
  expect(getBrowserCommand(command, false)).toBeUndefined();
  expect(getBrowserCommand({ ...command, metaKey: false, ctrlKey: true }, false)).toBe('address');
});
