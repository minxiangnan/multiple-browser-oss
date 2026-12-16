import { describe, expect, it } from 'vitest';
import { createDefaultWorkspace, recordSuccessfulUrlVisit } from '../../src/main/domain/workspace';
import { TEST_IPC_CHANNELS } from '../../src/shared/ipcChannels';
import { registerTestIpc, type TestIpcMain, type TestPartitionSummaryProvider } from '../../src/main/ipc/testIpc';

describe('test IPC registration', () => {
  it('does not register test handlers outside MB_E2E=1', () => {
    const ipcMain = createFakeIpcMain();
    const registered = registerTestIpc({
      env: {},
      ipcMain,
      getWorkspace: () => createDefaultWorkspace(1_783_200_000_000),
      getViewBounds: () => ({ x: 10, y: 20, width: 800, height: 600 })
    });

    expect(registered).toBe(false);
    expect(ipcMain.handlers).toEqual({});
  });

  it('registers a sanitized state snapshot only for MB_E2E=1', async () => {
    const workspace = recordSuccessfulUrlVisit(
      createDefaultWorkspace(1_783_200_000_000),
      { url: 'https://example.test/orders', title: 'Orders' },
      1_783_200_001_000
    );
    const ipcMain = createFakeIpcMain();
    const partitionSummaryProvider = createPartitionSummaryProvider();
    const registered = registerTestIpc({
      env: { MB_E2E: '1' },
      ipcMain,
      getWorkspace: () => workspace,
      getViewBounds: () => ({ x: 10, y: 20, width: 800, height: 600 }),
      getPartitionSummary: partitionSummaryProvider
    });

    expect(registered).toBe(true);
    expect(Object.keys(ipcMain.handlers)).toEqual([
      TEST_IPC_CHANNELS.getStateSnapshot,
      TEST_IPC_CHANNELS.getPartitionSummary
    ]);

    const snapshot = await ipcMain.handlers[TEST_IPC_CHANNELS.getStateSnapshot]();

    expect(snapshot).toMatchObject({
      activeContainerId: 'c_admin',
      viewBounds: { x: 10, y: 20, width: 800, height: 600 },
      groups: [{ id: 'g_work', name: '工作账号', order: 0, collapsed: false }],
      containers: [
        {
          id: 'c_admin',
          name: 'Admin',
          groupId: 'g_work',
          partition: 'persist:c_admin',
          viewport: { width: 1920, height: 1080 },
          devTools: { open: false, dock: 'bottom' }
        }
      ],
      urlHistory: [
        {
          url: 'https://example.test/orders',
          title: 'Orders',
          visitCount: 1
        }
      ],
      globalRefresh: null
    });
    expect(JSON.stringify(snapshot)).not.toContain('cookieValue');
    expect(JSON.stringify(snapshot)).not.toContain('localStorage');
    expect(JSON.stringify(snapshot)).not.toContain('IndexedDB');
    expect(JSON.stringify(snapshot)).not.toContain('vault');
    expect(JSON.stringify(snapshot)).not.toContain('password');
  });

  it('returns sanitized partition summaries without storage values only for MB_E2E=1', async () => {
    const ipcMain = createFakeIpcMain();
    const registered = registerTestIpc({
      env: { MB_E2E: '1' },
      ipcMain,
      getWorkspace: () => createDefaultWorkspace(1_783_200_000_000),
      getViewBounds: () => null,
      getPartitionSummary: createPartitionSummaryProvider()
    });

    expect(registered).toBe(true);

    const summary = await ipcMain.handlers[TEST_IPC_CHANNELS.getPartitionSummary](undefined, { containerId: 'c_admin' });

    expect(summary).toEqual({
      containerId: 'c_admin',
      partition: 'persist:c_admin',
      cookieNames: ['mb_user'],
      storagePathAvailable: true
    });
    expect(JSON.stringify(summary)).not.toContain('admin_user');
    expect(JSON.stringify(summary)).not.toContain('localStorage');
    expect(JSON.stringify(summary)).not.toContain('IndexedDB');
    expect(JSON.stringify(summary)).not.toContain('vault');
    expect(JSON.stringify(summary)).not.toContain('password');
  });

  it('registers active tab Ctrl wheel sender only for MB_E2E=1', async () => {
    const ipcMain = createFakeIpcMain();
    const sentDirections: string[] = [];
    const registered = registerTestIpc({
      env: { MB_E2E: '1' },
      ipcMain,
      getWorkspace: () => createDefaultWorkspace(1_783_200_000_000),
      getViewBounds: () => null,
      sendActiveTabCtrlWheel: (direction) => {
        sentDirections.push(direction);
        return { ok: true };
      }
    });

    expect(registered).toBe(true);
    expect(ipcMain.handlers[TEST_IPC_CHANNELS.sendActiveTabCtrlWheel]).toBeDefined();
    await expect(Promise.resolve(ipcMain.handlers[TEST_IPC_CHANNELS.sendActiveTabCtrlWheel](undefined, { direction: 'in' }))).resolves.toEqual({
      ok: true
    });
    expect(sentDirections).toEqual(['in']);
    await expect(
      Promise.resolve().then(() => ipcMain.handlers[TEST_IPC_CHANNELS.sendActiveTabCtrlWheel](undefined, { direction: 'sideways' }))
    ).rejects.toThrow('direction must be in or out');
  });

  it('registers active tab F12 sender only for MB_E2E=1', async () => {
    const ipcMain = createFakeIpcMain();
    let sent = 0;
    const registered = registerTestIpc({
      env: { MB_E2E: '1' },
      ipcMain,
      getWorkspace: () => createDefaultWorkspace(1_783_200_000_000),
      getViewBounds: () => null,
      sendActiveTabF12: () => {
        sent += 1;
        return { ok: true };
      }
    });

    expect(registered).toBe(true);
    expect(ipcMain.handlers[TEST_IPC_CHANNELS.sendActiveTabF12]).toBeDefined();
    await expect(Promise.resolve(ipcMain.handlers[TEST_IPC_CHANNELS.sendActiveTabF12]())).resolves.toEqual({ ok: true });
    expect(sent).toBe(1);
  });

  it('registers active tab DevTools F12 sender only for MB_E2E=1', async () => {
    const ipcMain = createFakeIpcMain();
    let sent = 0;
    const registered = registerTestIpc({
      env: { MB_E2E: '1' },
      ipcMain,
      getWorkspace: () => createDefaultWorkspace(1_783_200_000_000),
      getViewBounds: () => null,
      sendActiveTabDevToolsF12: () => {
        sent += 1;
        return { ok: true };
      }
    });

    expect(registered).toBe(true);
    expect(ipcMain.handlers[TEST_IPC_CHANNELS.sendActiveTabDevToolsF12]).toBeDefined();
    await expect(Promise.resolve(ipcMain.handlers[TEST_IPC_CHANNELS.sendActiveTabDevToolsF12]())).resolves.toEqual({ ok: true });
    expect(sent).toBe(1);
  });
});

function createFakeIpcMain(): TestIpcMain & {
  handlers: Record<string, (event?: unknown, input?: unknown) => unknown>;
} {
  return {
    handlers: {},
    handle(channel, handler) {
      this.handlers[channel] = handler;
    }
  };
}

function createPartitionSummaryProvider(): TestPartitionSummaryProvider {
  return async (containerId) => ({
    containerId,
    partition: `persist:${containerId}`,
    cookieNames: ['mb_user'],
    storagePathAvailable: true
  });
}
