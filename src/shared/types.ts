import type { ViewportPresetId } from './viewportPresets';

export const PUBLIC_WORKSPACE_TYPE_NAMES = [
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
] as const;

export interface ContainerGroup {
  id: string;
  name: string;
  order: number;
  collapsed: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface ContainerPermissionState {
  defaultPolicy: 'allow';
  sitePermissions: Record<string, Record<string, 'allow'>>;
  updatedAt: number;
}

export interface ViewportConfig {
  presetId: ViewportPresetId;
  width: number;
  height: number;
  scale: number;
  rotated: boolean;
  fitToWindow: boolean;
}

export type ViewportUpdate = Partial<ViewportConfig>;

export type DevToolsDock = 'bottom' | 'right' | 'window';

export interface DevToolsConfig {
  open: boolean;
  dock: DevToolsDock;
  size: number;
  lastPanel?: string;
}

export type DevToolsUpdate = Partial<DevToolsConfig>;

export interface Container {
  networkProfileId?: string;
  network?: import('./network').NetworkProfile;
  id: string;
  groupId: string;
  name: string;
  color: string;
  order: number;
  permissions: ContainerPermissionState;
  viewport: ViewportConfig;
  devTools: DevToolsConfig;
  note?: string;
  createdAt: number;
  updatedAt: number;
}

export interface NavigationState {
  canNavigateBack: boolean;
  canNavigateForward: boolean;
}

export interface Tab {
  openerId?: string;
  id: string;
  containerId: string;
  url: string;
  title: string;
  favicon: string | null;
  isLoading: boolean;
  navigation: NavigationState;
  devTools: DevToolsConfig;
  lastError?: string | null;
  createdAt: number;
  updatedAt: number;
}

export type TabRuntimeUpdate = Partial<Pick<Tab, 'url' | 'title' | 'favicon' | 'isLoading' | 'navigation' | 'lastError'>> & {
  visitSucceeded?: boolean;
};

export interface Bookmark {
  containerId?: string;
  id: string;
  title: string;
  url: string;
  favicon?: string;
  createdAt: number;
  updatedAt: number;
}

export interface UrlHistoryEntry {
  id: string;
  url: string;
  title: string;
  visitCount: number;
  createdAt: number;
  lastVisitedAt: number;
  updatedAt: number;
}

export interface DownloadItemState {
  id: string;
  containerId: string;
  filename: string;
  url: string;
  savePath: string;
  state: 'progressing' | 'completed' | 'cancelled' | 'interrupted';
  receivedBytes: number;
  totalBytes: number;
  startedAt: number;
  updatedAt: number;
}

export type ExtensionInstallScope =
  | { type: 'all-containers' }
  | { type: 'selected-containers'; containerIds: string[] };

export interface ExtensionAction {
  defaultTitle?: string;
  defaultPopup?: string;
}

export type ExtensionCompatibilityStatus = 'unknown' | 'supported' | 'partial' | 'blocked';

export interface ExtensionCompatibilityFailure {
  scenario: string;
  missingApi?: string;
  symptom: string;
  impact: string;
  workaround?: string;
  defectId?: string;
}

export interface ExtensionCompatibilityRecord {
  extensionName: string;
  requestedVersion: string;
  testedVersion: string;
  testedAt: number;
  result: Exclude<ExtensionCompatibilityStatus, 'unknown'>;
  testedElectronVersion: string;
  testedChromiumVersion: string;
  installSource: 'builtin' | 'unpacked' | 'zip';
  passedScenarios: string[];
  failedScenarios: ExtensionCompatibilityFailure[];
  notes?: string;
}

export type ExtensionDebugTargetType = 'service-worker' | 'background' | 'popup';

export interface ExtensionDebugTarget {
  type: ExtensionDebugTargetType;
  title: string;
  available: boolean;
}

export interface ExtensionInstall {
  id: string;
  runtimeExtensionId?: string;
  name: string;
  version: string;
  description?: string;
  manifestVersion?: number;
  action?: ExtensionAction;
  sourceType: 'builtin' | 'unpacked' | 'zip';
  managedPath: string;
  enabled: boolean;
  pinned: boolean;
  installScope: ExtensionInstallScope;
  grantedPermissions: string[];
  grantedHostPermissions: string[];
  compatibility: ExtensionCompatibilityStatus;
  compatibilityRecord?: ExtensionCompatibilityRecord;
  createdAt: number;
  updatedAt: number;
}

export interface ExtensionDetails extends ExtensionInstall {
  debugTargets: ExtensionDebugTarget[];
}

export interface CreateExtensionInstallInput {
  id: string;
  runtimeExtensionId?: string;
  name: string;
  version: string;
  description?: string;
  manifestVersion?: number;
  action?: ExtensionAction;
  sourceType: ExtensionInstall['sourceType'];
  managedPath: string;
  permissions?: string[];
  hostPermissions?: string[];
  compatibility?: ExtensionCompatibilityStatus;
  compatibilityRecord?: ExtensionCompatibilityRecord;
}

export const sleepMinutes = [1, 5, 10, 15, 30, 60, 120, 0];

export interface SleepMarker {
  state: 'deep' | 'light';
  since: number;
}

export interface SleepStatus {
  state: SleepMarker['state'] | 'awake' | 'checking' | 'unloaded';
  since?: number;
  reason: string;
  nextAt?: number;
}

export interface UiPreferences {
  deepSleepMinutes: number;
  keepAwakeContainerIds: string[];
  sidebarWidth: number;
  sidebarCollapsed: boolean;
  statusBarCollapsed: boolean;
  globalRefreshPanelOpen: boolean;
  lastSavedAt: number;
}

export type UiPreferencesUpdate = Partial<UiPreferences>;

export interface GlobalRefreshState {
  running: boolean;
  totalTabs: number;
  refreshedTabs: number;
  failedTabs: Array<{ tabId: string; containerId: string; url: string; reason: string }>;
  startedAt: number;
  finishedAt?: number;
}

export interface WorkspaceState {
  groups: ContainerGroup[];
  networkProfiles: import('./network').SavedNetwork[];
  containers: Container[];
  tabs: Tab[];
  bookmarks: Bookmark[];
  urlHistory: UrlHistoryEntry[];
  extensions: ExtensionInstall[];
  activeContainerId: string | null;
  activeTabByContainer: Record<string, string>;
  globalRefresh: GlobalRefreshState | null;
  ui: UiPreferences;
}

export type WorkspaceRestoreSnapshot = WorkspaceState;
