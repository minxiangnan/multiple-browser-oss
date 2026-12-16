import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { PUBLIC_WORKSPACE_TYPE_NAMES } from '../../src/shared/types';
import type {
  Bookmark,
  Container,
  ContainerGroup,
  DevToolsConfig,
  DownloadItemState,
  ExtensionInstall,
  GlobalRefreshState,
  Tab,
  UiPreferences,
  UrlHistoryEntry,
  ViewportConfig,
  WorkspaceState
} from '../../src/shared/types';

describe('shared public workspace types', () => {
  it('exports one renderer-safe public type entry for workspace projections', () => {
    expect(PUBLIC_WORKSPACE_TYPE_NAMES).toEqual([
      'ContainerGroup',
      'Container',
      'Tab',
      'Bookmark',
      'UrlHistoryEntry',
      'ViewportConfig',
      'DevToolsConfig',
      'DownloadItemState',
      'ExtensionInstall',
      'UiPreferences',
      'GlobalRefreshState',
      'WorkspaceState'
    ]);
  });

  it('keeps renderer and preload public type imports out of main domain modules', () => {
    const preloadSource = readFileSync(resolve(process.cwd(), 'src/preload/index.ts'), 'utf8');
    const rendererSource = readFileSync(resolve(process.cwd(), 'src/renderer/src/App.tsx'), 'utf8');
    const sharedTypesSource = readFileSync(resolve(process.cwd(), 'src/shared/types.ts'), 'utf8');

    expect(preloadSource).toContain("from '../shared/types'");
    expect(rendererSource).toContain("from '../../shared/types'");
    expect(preloadSource).not.toContain("../main/domain/workspace");
    expect(rendererSource).not.toContain('../../main/domain/workspace');
    expect(sharedTypesSource).not.toContain('../main/domain/workspace');
    expect(sharedTypesSource).not.toContain('../../main/domain/workspace');
  });

  it('preserves the public workspace relationships used by preload, renderer, and tests', () => {
    expectTypeOf<WorkspaceState['groups'][number]>().toEqualTypeOf<ContainerGroup>();
    expectTypeOf<WorkspaceState['containers'][number]>().toEqualTypeOf<Container>();
    expectTypeOf<WorkspaceState['tabs'][number]>().toEqualTypeOf<Tab>();
    expectTypeOf<WorkspaceState['bookmarks'][number]>().toEqualTypeOf<Bookmark>();
    expectTypeOf<WorkspaceState['urlHistory'][number]>().toEqualTypeOf<UrlHistoryEntry>();
    expectTypeOf<WorkspaceState['extensions'][number]>().toEqualTypeOf<ExtensionInstall>();
    expectTypeOf<WorkspaceState['ui']>().toEqualTypeOf<UiPreferences>();
    expectTypeOf<WorkspaceState['globalRefresh']>().toEqualTypeOf<GlobalRefreshState | null>();

    const viewport: ViewportConfig = {
      presetId: '1080p',
      width: 1920,
      height: 1080,
      scale: 1,
      rotated: false,
      fitToWindow: true
    };
    const devTools: DevToolsConfig = { open: false, dock: 'bottom', size: 260 };
    const download: DownloadItemState = {
      id: 'download_1',
      containerId: 'container_1',
      filename: 'fixture.txt',
      url: 'https://example.test/fixture.txt',
      savePath: 'C:/tmp/fixture.txt',
      state: 'completed',
      receivedBytes: 12,
      totalBytes: 12,
      startedAt: 1,
      updatedAt: 2
    };

    expect(viewport.presetId).toBe('1080p');
    expect(devTools.dock).toBe('bottom');
    expect(download.state).toBe('completed');
  });
});
