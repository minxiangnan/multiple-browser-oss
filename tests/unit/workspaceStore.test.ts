import { afterEach, describe, expect, it } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createContainer,
  createBookmark,
  createDefaultWorkspace,
  createTab,
  deleteContainer,
  recordSuccessfulUrlVisit,
  updateContainerNotes,
  updateUiPreferences
} from '../../src/main/domain/workspace';
import { WorkspaceStore } from '../../src/main/stores/WorkspaceStore';

let tempRoots: string[] = [];

afterEach(() => {
  for (const root of tempRoots) {
    rmSync(root, { recursive: true, force: true });
  }
  tempRoots = [];
});

describe('WorkspaceStore', () => {
  it('recovers original partition IDs when the container index is damaged or contains duplicate IDs', () => {
    const root = createTempRoot();
    const store = new WorkspaceStore(root);
    const workspace = createContainer(store.load(), { groupId: 'g_work', name: 'Client', color: '#abcdef' });
    store.save(workspace);
    const first = workspace.containers[0];
    for (const invalid of ['{broken', '[]', JSON.stringify([first, first])]) {
      writeFileSync(join(root, 'containers.json'), invalid);
      expect(new WorkspaceStore(root).load().containers).toEqual(workspace.containers);
    }
  });

  it('backs up a wrong JSON root type and recovers an empty group list', () => {
    const root = createTempRoot();
    const store = new WorkspaceStore(root);
    const workspace = store.load();
    writeFileSync(join(root, 'session-restore.json'), 'null');
    writeFileSync(join(root, 'groups.json'), '[]');
    const restored = new WorkspaceStore(root).load();
    expect(readFileSync(join(root, 'session-restore.json.bak'), 'utf8')).toBe('null');
    expect(restored.groups).toHaveLength(1);
    expect(restored.containers[0]).toMatchObject({ id: workspace.containers[0].id, groupId: restored.groups[0].id });
  });

  it('reads without rewriting files and saves only changed sections', () => {
    const root = createTempRoot();
    const store = new WorkspaceStore(root);
    const workspace = store.load();
    const groups = join(root, 'groups.json');
    const ui = join(root, 'ui-preferences.json');
    utimesSync(groups, 100, 100);
    utimesSync(ui, 100, 100);

    store.load().groups[0].name = 'unsaved edit';
    expect(store.load().groups[0].name).toBe(workspace.groups[0].name);
    expect(statSync(ui).mtimeMs).toBe(100_000);
    store.save(updateUiPreferences(workspace, { sidebarWidth: 340 }));
    expect(statSync(groups).mtimeMs).toBe(100_000);
    expect(readJson(root, 'ui-preferences.json')).toMatchObject({ sidebarWidth: 340 });
  });

  it('creates and persists a default workspace when no file exists', () => {
    const root = createTempRoot();
    const store = new WorkspaceStore(root, () => 1_783_200_000_000);

    const workspace = store.load();

    expect(workspace.groups[0].name).toBe('工作账号');
    expect(workspace.containers[0].name).toBe('Admin');
    expect(workspace.tabs[0].url).toBe('https://www.baidu.com');
    expect(new WorkspaceStore(root).load().activeContainerId).toBe(workspace.activeContainerId);
  });

  it('saves and restores additional tabs and active state', () => {
    const root = createTempRoot();
    const store = new WorkspaceStore(root, () => 1_783_200_000_000);
    const workspace = store.load();
    const updated = createTab(workspace, workspace.containers[0].id, 'https://example.test/orders', 1_783_200_001_000);

    store.save(updated);
    const restored = new WorkspaceStore(root).load();

    expect(restored.tabs.map((tab) => tab.url)).toEqual(['https://www.baidu.com', 'https://example.test/orders']);
    expect(restored.activeTabByContainer[workspace.containers[0].id]).toBe(updated.tabs[1].id);
  });

  it('persists workspace state into separate JSON files including URL history', () => {
    const root = createTempRoot();
    const store = new WorkspaceStore(root, () => 1_783_200_000_000);
    const workspace = store.load();
    const withTab = createTab(workspace, workspace.containers[0].id, 'https://example.test/orders', 1_783_200_001_000);
    const withHistory = recordSuccessfulUrlVisit(
      withTab,
      { url: 'https://example.test/orders', title: 'Orders' },
      1_783_200_002_000
    );
    const withBookmark = createBookmark(
      withHistory,
      { title: 'Orders', url: 'https://example.test/orders' },
      1_783_200_003_000
    );
    const withNote = updateContainerNotes(
      withBookmark,
      withBookmark.containers[0].id,
      '明文备注会随容器配置保存',
      1_783_200_004_000
    );
    const updated = updateUiPreferences(withNote, {
      sidebarWidth: 340, deepSleepMinutes: 30, keepAwakeContainerIds: ['c_admin']
    }, 1_783_200_005_000);

    store.save(updated);

    expect(readJson(root, 'groups.json')).toEqual(updated.groups);
    expect(readJson(root, 'containers.json')).toEqual(updated.containers);
    expect(readJson(root, 'bookmarks.json')).toEqual(updated.bookmarks);
    expect(readJson(root, 'url-history.json')).toEqual(updated.urlHistory);
    expect(readJson(root, 'ui-preferences.json')).toEqual(updated.ui);
    expect(readJson(root, 'session-restore.json')).toEqual({
      tabs: updated.tabs,
      activeContainerId: updated.activeContainerId,
      activeTabByContainer: updated.activeTabByContainer,
      globalRefresh: updated.globalRefresh
    });
    expect(existsSync(join(root, 'workspace.json'))).toBe(false);

    const restored = new WorkspaceStore(root).load();
    expect(restored.containers[0].note).toBe('明文备注会随容器配置保存');
    expect(restored.urlHistory).toEqual(updated.urlHistory);
    expect(restored.bookmarks).toEqual(updated.bookmarks);
    expect(restored.ui.sidebarWidth).toBe(340);
    expect(restored.ui.deepSleepMinutes).toBe(30);
    expect(restored.ui.keepAwakeContainerIds).toEqual(['c_admin']);
  });

  it('migrates a legacy workspace.json snapshot to split persistence files', () => {
    const root = createTempRoot();
    const legacyWorkspace = recordSuccessfulUrlVisit(
      createTab(createDefaultWorkspace(1_783_200_000_000), 'c_admin', 'https://example.test/orders', 1_783_200_001_000),
      { url: 'https://example.test/orders', title: 'Orders' },
      1_783_200_002_000
    );
    writeFileSync(join(root, 'workspace.json'), `${JSON.stringify(legacyWorkspace, null, 2)}\n`, 'utf8');

    const restored = new WorkspaceStore(root).load();

    expect(restored.urlHistory).toEqual(legacyWorkspace.urlHistory);
    expect(readJson(root, 'url-history.json')).toEqual(legacyWorkspace.urlHistory);
    expect(readJson(root, 'session-restore.json')).toMatchObject({
      activeContainerId: legacyWorkspace.activeContainerId,
      activeTabByContainer: legacyWorkspace.activeTabByContainer
    });
  });

  it('backs up corrupt session restore data without reviving deleted containers or leaving the app tabless', () => {
    const root = createTempRoot();
    const store = new WorkspaceStore(root, () => 1_783_200_000_000);
    const workspace = store.load();
    const withGroup = workspace.groups[0];
    const withClient = createContainer(
      workspace,
      { groupId: withGroup.id, name: 'Client 1', color: '#f5222d' },
      1_783_200_001_000
    );
    const admin = withClient.containers.find((container) => container.name === 'Admin')!;
    const clientOnly = deleteContainer(withClient, admin.id, 1_783_200_002_000);
    const client = clientOnly.containers.find((container) => container.name === 'Client 1')!;
    store.save(clientOnly);
    writeFileSync(join(root, 'session-restore.json'), '{broken', 'utf8');

    const restored = new WorkspaceStore(root, () => 1_783_200_003_000).load();

    expect(readFileSync(join(root, 'session-restore.json.bak'), 'utf8')).toBe('{broken');
    expect(restored.containers.map((container) => container.id)).toEqual([client.id]);
    expect(restored.containers.some((container) => container.id === admin.id)).toBe(false);
    expect(restored.activeContainerId).toBe(client.id);
    expect(restored.activeTabByContainer[client.id]).toBe(restored.tabs[0].id);
    expect(restored.tabs).toEqual([
      expect.objectContaining({
        containerId: client.id,
        title: '百度',
        url: 'https://www.baidu.com'
      })
    ]);
    expect(readJson(root, 'session-restore.json')).toMatchObject({
      activeContainerId: client.id,
      activeTabByContainer: { [client.id]: restored.tabs[0].id }
    });
  });

  it('keeps containers visible by rehoming them when the groups file is corrupt', () => {
    const root = createTempRoot();
    const store = new WorkspaceStore(root, () => 1_783_200_000_000);
    const workspace = store.load();
    const withClientGroup = createContainer(
      {
        ...workspace,
        groups: [
          ...workspace.groups,
          {
            id: 'g_client',
            name: '客户环境',
            order: 1,
            collapsed: false,
            createdAt: 1_783_200_001_000,
            updatedAt: 1_783_200_001_000
          }
        ]
      },
      { groupId: 'g_client', name: 'Client 1', color: '#f5222d' },
      1_783_200_002_000
    );
    store.save(withClientGroup);
    writeFileSync(join(root, 'groups.json'), '{broken', 'utf8');

    const restored = new WorkspaceStore(root, () => 1_783_200_003_000).load();

    expect(readFileSync(join(root, 'groups.json.bak'), 'utf8')).toBe('{broken');
    expect(restored.groups.map((group) => group.id)).toEqual(['g_work']);
    expect(restored.containers.find((container) => container.name === 'Client 1')).toMatchObject({
      groupId: 'g_work'
    });
    expect(readJson(root, 'containers.json')).toEqual(restored.containers);
  });
});

function createTempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'multi-browser-workspace-'));
  tempRoots.push(root);
  return root;
}

function readJson(root: string, name: string): unknown {
  return JSON.parse(readFileSync(join(root, name), 'utf8')) as unknown;
}
