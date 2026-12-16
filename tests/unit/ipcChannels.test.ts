import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { IPC_CHANNELS, IPC_EVENTS, TEST_IPC_CHANNELS } from '../../src/shared/ipcChannels';

describe('shared IPC channel contracts', () => {
  it('defines stable channel names for all public preload APIs', () => {
    expect(IPC_CHANNELS).toMatchObject({
      passwordEnabled: 'password:enabled',
      passwordChange: 'password:change',
      passwordUnlock: 'password:unlock',
      shellPainted: 'window:shellPainted',
      stateGet: 'state:get',
      layoutSetContentBounds: 'layout:setContentBounds',
      groupCreate: 'group:create',
      groupRename: 'group:rename',
      groupSetCollapsed: 'group:setCollapsed',
      groupDelete: 'group:delete',
      groupReorder: 'group:reorder',
      containerCreate: 'container:create',
      containerRename: 'container:rename',
      containerActivate: 'container:activate',
      containerSleep: 'container:sleep',
      sleepMarkers: 'container:sleepMarkers',
      containerMoveToGroup: 'container:moveToGroup',
      containerReorder: 'container:reorder',
      containerUpdateNotes: 'container:updateNotes',
      containerClearData: 'container:clearData',
      containerDelete: 'container:delete',
      viewportUpdateActive: 'viewport:updateActive',
      uiUpdatePreferences: 'ui:updatePreferences',
      workspaceRefreshAllTabs: 'workspace:refreshAllTabs',
      bookmarkCreate: 'bookmark:create',
      bookmarkCreateActive: 'bookmark:createActive',
      bookmarkUpdate: 'bookmark:update',
      bookmarkDelete: 'bookmark:delete',
      bookmarkOpen: 'bookmark:open',
      tabCreateActive: 'tab:createActive',
      tabActivate: 'tab:activate',
      tabClose: 'tab:close',
      tabNavigateActive: 'tab:navigateActive',
      tabReloadActive: 'tab:reloadActive',
      tabStopActive: 'tab:stopActive',
      tabNavigateBackActive: 'tab:navigateBackActive',
      tabNavigateForwardActive: 'tab:navigateForwardActive',
      devtoolsSetActive: 'devtools:setActive',
      devtoolsToggleActive: 'devtools:toggleActive',
      devtoolsContentShortcut: 'devtools:contentShortcut',
      downloadList: 'download:list',
      downloadOpen: 'download:open',
      downloadShowInFolder: 'download:showInFolder',
      downloadCancel: 'download:cancel',
      extensionInstallUnpacked: 'extension:installUnpacked',
      extensionInstallZip: 'extension:installZip',
      extensionSetEnabled: 'extension:setEnabled',
      extensionSetPinned: 'extension:setPinned',
      extensionReloadAll: 'extension:reloadAll',
      extensionRemove: 'extension:remove',
      extensionOpenPopup: 'extension:openPopup',
      windowMinimize: 'window:minimize',
      windowToggleMaximize: 'window:toggleMaximize',
      windowClose: 'window:close'
    });
    expect(IPC_EVENTS).toEqual({
      updateChanged: 'update:changed',
      sleepChanged: 'container:sleepChanged',
      browserCommand: 'browser:command',
      contentFocused: 'content:focused',
      stateChanged: 'state:changed',
      downloadUpdated: 'download:updated',
      networkIssuesChanged: 'network:issuesChanged',
      windowCloseRequested: 'window:closeRequested',
      windowMaximized: 'window:maximized'
    });
    expect(TEST_IPC_CHANNELS).toEqual({
      getStateSnapshot: 'test:getStateSnapshot',
      getPartitionSummary: 'test:getPartitionSummary',
      sendActiveTabCtrlWheel: 'test:sendActiveTabCtrlWheel',
      sendActiveTabF12: 'test:sendActiveTabF12',
      sendActiveTabDevToolsF12: 'test:sendActiveTabDevToolsF12'
    });
  });

  it('keeps channel values unique and wires main/preload through the shared constants', () => {
    const allChannels = [...Object.values(IPC_CHANNELS), ...Object.values(IPC_EVENTS), ...Object.values(TEST_IPC_CHANNELS)];
    expect(new Set(allChannels).size).toBe(allChannels.length);

    const mainSource = readFileSync(resolve(process.cwd(), 'src/main/index.ts'), 'utf8');
    const preloadSource = readFileSync(resolve(process.cwd(), 'src/preload/index.ts'), 'utf8');
    const contentPreloadSource = readFileSync(resolve(process.cwd(), 'src/preload/content.ts'), 'utf8');
    const testIpcSource = readFileSync(resolve(process.cwd(), 'src/main/ipc/testIpc.ts'), 'utf8');

    expect(mainSource).toContain('../shared/ipcChannels');
    expect(preloadSource).toContain('../shared/ipcChannels');
    expect(contentPreloadSource).toContain('../shared/ipcChannels');
    expect(testIpcSource).toContain('../../shared/ipcChannels');
    expect(mainSource).not.toMatch(/ipcMain\.handle\(\s*['"`]/);
    expect(preloadSource).not.toMatch(/ipcRenderer\.(invoke|on|off)\(\s*['"`]/);
    expect(contentPreloadSource).not.toMatch(/ipcRenderer\.(send|invoke|on|off)\(\s*['"`]/);
    expect(testIpcSource).not.toMatch(/ipcMain\.handle\(\s*['"`]/);
  });
});
