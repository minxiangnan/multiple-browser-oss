import { existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  createDefaultWorkspace,
  restoreWorkspaceSnapshot,
  serializeWorkspaceForRestore,
  type WorkspaceState
} from '../domain/workspace';
import { JsonFileStore } from './JsonFileStore';

type WorkspaceGroups = WorkspaceState['groups'];
type WorkspaceContainers = WorkspaceState['containers'];
type WorkspaceTabs = WorkspaceState['tabs'];
type WorkspaceBookmarks = WorkspaceState['bookmarks'];
type WorkspaceUrlHistory = WorkspaceState['urlHistory'];
type WorkspaceExtensions = WorkspaceState['extensions'];
type WorkspaceUi = WorkspaceState['ui'];

interface SessionRestoreData {
  tabs: WorkspaceTabs;
  activeContainerId: WorkspaceState['activeContainerId'];
  activeTabByContainer: WorkspaceState['activeTabByContainer'];
  globalRefresh: WorkspaceState['globalRefresh'];
}

export class WorkspaceStore {
  private current?: WorkspaceState;
  private readonly legacyPath: string;
  private readonly legacyStore: JsonFileStore<WorkspaceState>;
  private readonly profilesStore: JsonFileStore<WorkspaceState['networkProfiles']>;
  private readonly groupsStore: JsonFileStore<WorkspaceGroups>;
  private readonly containerBackup: JsonFileStore<WorkspaceContainers>;
  private readonly containersStore: JsonFileStore<WorkspaceContainers>;
  private readonly sessionRestoreStore: JsonFileStore<SessionRestoreData>;
  private readonly bookmarksStore: JsonFileStore<WorkspaceBookmarks>;
  private readonly urlHistoryStore: JsonFileStore<WorkspaceUrlHistory>;
  private readonly extensionsStore: JsonFileStore<WorkspaceExtensions>;
  private readonly uiPreferencesStore: JsonFileStore<WorkspaceUi>;

  constructor(
    private readonly userDataPath: string,
    private readonly now: () => number = Date.now
  ) {
    const defaultWorkspace = createDefaultWorkspace(this.now());
    this.legacyPath = join(userDataPath, 'workspace.json');
    this.legacyStore = new JsonFileStore(this.legacyPath, defaultWorkspace);
    this.profilesStore = new JsonFileStore(join(userDataPath, 'network-profiles.json'), defaultWorkspace.networkProfiles);
    this.groupsStore = new JsonFileStore(join(userDataPath, 'groups.json'), defaultWorkspace.groups);
    this.containersStore = new JsonFileStore<WorkspaceContainers>(join(userDataPath, 'containers.json'), []);
    this.containerBackup = new JsonFileStore<WorkspaceContainers>(join(userDataPath, 'containers.recovery.json'), []);
    this.sessionRestoreStore = new JsonFileStore(
      join(userDataPath, 'session-restore.json'),
      pickSessionRestore(defaultWorkspace)
    );
    this.bookmarksStore = new JsonFileStore(join(userDataPath, 'bookmarks.json'), defaultWorkspace.bookmarks);
    this.urlHistoryStore = new JsonFileStore(join(userDataPath, 'url-history.json'), defaultWorkspace.urlHistory);
    this.extensionsStore = new JsonFileStore(
      join(userDataPath, 'extensions', 'extensions.json'),
      defaultWorkspace.extensions
    );
    this.uiPreferencesStore = new JsonFileStore(join(userDataPath, 'ui-preferences.json'), defaultWorkspace.ui);
  }

  load(): WorkspaceState {
    if (this.current) {
      return serializeWorkspaceForRestore(this.current);
    }
    const workspace = restoreWorkspaceSnapshot(this.loadPersistedWorkspace(), this.now());
    this.save(workspace);
    return workspace;
  }

  save(workspace: WorkspaceState): void {
    const snapshot = serializeWorkspaceForRestore(workspace);
    this.groupsStore.write(snapshot.groups);
    this.containersStore.write(snapshot.containers);
    this.containerBackup.write(snapshot.containers);
    this.sessionRestoreStore.write(pickSessionRestore(snapshot));
    this.bookmarksStore.write(snapshot.bookmarks);
    this.urlHistoryStore.write(snapshot.urlHistory);
    this.extensionsStore.write(snapshot.extensions);
    this.uiPreferencesStore.write(snapshot.ui);
    this.profilesStore.write(snapshot.networkProfiles);
    this.current = snapshot;
  }

  private loadPersistedWorkspace(): WorkspaceState {
    if (!this.hasSplitPersistence() && existsSync(this.legacyPath)) {
      return this.legacyStore.read();
    }

    const sessionRestore = this.sessionRestoreStore.read();
    return {
      networkProfiles: this.profilesStore.read(),
      groups: this.groupsStore.read(),
      containers: this.loadContainers(),
      tabs: sessionRestore.tabs,
      bookmarks: this.bookmarksStore.read(),
      urlHistory: this.urlHistoryStore.read(),
      extensions: this.extensionsStore.read(),
      activeContainerId: sessionRestore.activeContainerId,
      activeTabByContainer: sessionRestore.activeTabByContainer,
      globalRefresh: sessionRestore.globalRefresh,
      ui: this.uiPreferencesStore.read()
    };
  }

  private loadContainers(): WorkspaceContainers {
    for (const store of [this.containersStore, this.containerBackup]) {
      const containers = store.read();
      if (!containers.length || containers.some((container) =>
        typeof container?.id !== 'string' || !/^[a-z0-9_-]+$/i.test(container.id))) continue;
      const ids = new Set(containers.map((container) => container.id.toLowerCase()));
      if (ids.size === containers.length) return containers;
    }
    return createDefaultWorkspace(this.now()).containers;
  }

  private hasSplitPersistence(): boolean {
    return [
      'groups.json',
      'containers.json',
      'containers.recovery.json',
      'session-restore.json',
      'bookmarks.json',
      'url-history.json',
      join('extensions', 'extensions.json'),
      'ui-preferences.json'
    ].some((fileName) => existsSync(join(this.userDataPath, fileName)));
  }
}

function pickSessionRestore(workspace: WorkspaceState): SessionRestoreData {
  return {
    tabs: workspace.tabs,
    activeContainerId: workspace.activeContainerId,
    activeTabByContainer: workspace.activeTabByContainer,
    globalRefresh: workspace.globalRefresh
  };
}
