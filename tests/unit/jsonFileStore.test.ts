import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JsonFileStore } from '../../src/main/stores/JsonFileStore';

let tempRoots: string[] = [];

afterEach(() => {
  for (const root of tempRoots) {
    rmSync(root, { recursive: true, force: true });
  }
  tempRoots = [];
});

describe('JsonFileStore', () => {
  it('returns the default value when the file does not exist', () => {
    const root = createTempRoot();
    const store = new JsonFileStore<{ name: string }>(join(root, 'groups.json'), { name: 'default' });

    expect(store.read()).toEqual({ name: 'default' });
  });

  it('writes JSON atomically enough for the next read to load the same value', () => {
    const root = createTempRoot();
    const store = new JsonFileStore<{ name: string }>(join(root, 'containers.json'), { name: 'default' });

    store.write({ name: 'Admin' });

    expect(store.read()).toEqual({ name: 'Admin' });
    expect(JSON.parse(readFileSync(join(root, 'containers.json'), 'utf8'))).toEqual({ name: 'Admin' });
  });

  it('backs up a corrupt JSON file and falls back to the default value', () => {
    const root = createTempRoot();
    const file = join(root, 'session-restore.json');
    writeFileSync(file, '{broken', 'utf8');
    const store = new JsonFileStore<{ restored: boolean }>(file, { restored: false });

    expect(store.read()).toEqual({ restored: false });
    expect(readFileSync(`${file}.bak`, 'utf8')).toBe('{broken');
  });
});

function createTempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'multi-browser-store-'));
  tempRoots.push(root);
  return root;
}
