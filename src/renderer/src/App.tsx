import { DEFAULT_HOME_URL } from '../../shared/home';
import { sleepMinutes } from '../../shared/types';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  ArrowDown,
  ArrowUp,
  Box,
  PanelsTopLeft,
  Cable,
  ChevronDown,
  ChevronRight,
  Download,
  Globe,
  Network,
  Settings,
  Moon,
  Pin,
  ShieldCheck,
  Route,
  Home,
  Lock,
  Maximize,
  Minus,
  MoreVertical,
  MoveRight,
  PanelBottom,
  PanelRight,
  Pencil,
  Plus,
  Puzzle,
  RefreshCw,
  Search,
  Star,
  StickyNote,
  Trash2,
  X
} from 'lucide-react';
import type {
  Dispatch,
  FormEvent,
  KeyboardEvent as ReactKeyboardEvent,
  PointerEvent as ReactPointerEvent,
  SetStateAction
} from 'react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type {
  Bookmark,
  Container,
  ContainerGroup,
  DevToolsDock,
  DevToolsUpdate,
  DownloadItemState,
  ExtensionCompatibilityRecord,
  ExtensionDebugTarget,
  ExtensionDebugTargetType,
  ExtensionDetails,
  ExtensionInstall,
  ExtensionInstallScope,
  GlobalRefreshState,
  SleepMarker,
  UiPreferencesUpdate,
  UrlHistoryEntry,
  ViewportConfig,
  ViewportUpdate,
  WorkspaceState
} from '../../shared/types';
import {
  VIEWPORT_PRESETS,
  VIEWPORT_SCALE_STEPS,
  getViewportPresetOrCustom
} from '../../shared/viewportPresets';
import { getBrowserCommand, type BrowserCommand } from '../../shared/browserShortcuts';
import { networkLabel, type SavedNetwork } from '../../shared/network';
import { Choice } from './Choice';
import { NetworkDialog } from './NetworkDialog';
import { PasswordDialog, UnlockWindow } from './StartupPassword';
import { UpdateButton, UpdateDialog, useUpdateStatus } from './Updates';
import { SleepIcon, SleepMenuAction, SleepTooltip, useSleepMarkers } from './ContainerSleep';
import type { ViewportPreset } from '../../shared/viewportPresets';

const viewportPresets: readonly ViewportPreset[] = VIEWPORT_PRESETS;
const isMac = navigator.platform.startsWith('Mac');
const viewportScaleSteps: readonly number[] = VIEWPORT_SCALE_STEPS;
const defaultSidebarWidth = 292;
const minSidebarWidth = 200;
const maxSidebarWidth = 420;
const minViewportWidth = 320;
const minViewportHeight = 240;
const maxViewportWidth = 7680;
const maxViewportHeight = 4320;
const transientFloatingRootSelector = '[data-floating-root="true"]';
const transientFloatingTriggerSelector = '[data-floating-trigger="true"]';
const floatingTriggerFocusGraceMs = 500;
type InternalPage = 'browser' | 'extensions';
type NativeContentBounds = { x: number; y: number; width: number; height: number };

type ConfirmAction =
  | { type: 'clear'; containerId: string; containerName: string }
  | { type: 'delete'; containerId: string; containerName: string }
  | { type: 'delete-group'; groupId: string; groupName: string };
type CreateDialog = { type: 'group' } | { type: 'container'; groupId: string };

const containerColorChoices = ['#178EA6', '#ff6a00', '#9c27ff', '#f5222d', '#f6ad00', '#16a34a', '#2563eb', '#94a3b8'];

export function App() {
  return window.startupLock ? <UnlockWindow lock={window.startupLock} /> : <WorkspaceLoader />;
}

function WindowControls({ onClose }: { onClose: () => void }) {
  return (
    <div className="windowControls">
      <button onClick={() => window.multiBrowser?.minimizeWindow()} title="最小化">
        <Minus size={14} />
      </button>
      <button onClick={() => window.multiBrowser?.toggleMaximizeWindow()} title="最大化">
        <Maximize size={13} />
      </button>
      <button className="closeButton" onClick={onClose} title="关闭">
        <X size={15} />
      </button>
    </div>
  );
}

function WorkspaceLoader() {
  const [workspace, setWorkspace] = useState<WorkspaceState | null>(null);
  const [startupError, setStartupError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [closing, setClosing] = useState(false);
  const closeDialog = useRef<HTMLDialogElement>(null);
  useEffect(() => window.multiBrowser?.onCloseRequested(() => setClosing(true)), []);
  useEffect(() => {
    const dialog = closeDialog.current;
    if (!closing || !dialog) return;
    dialog.showModal();
    return () => dialog.close();
  }, [closing]);
  const updateWorkspace = useCallback((update: SetStateAction<WorkspaceState>) => {
    if (typeof update === 'function') {
      setWorkspace((current) => current && update(current));
    } else {
      setWorkspace(update);
    }
  }, []);

  useEffect(() => {
    let active = true;
    let receivedUpdate = false;
    const unsubscribe = window.multiBrowser?.onStateChanged((state) => {
      receivedUpdate = true;
      setWorkspace(state);
    });
    async function loadWorkspace(): Promise<void> {
      try {
        const state = await window.multiBrowser.stateGet();
        if (active && !receivedUpdate) setWorkspace(state);
      } catch {
        if (active) setStartupError(true);
      }
    }
    // Leave a full paint between mounting the loader and requesting the workspace.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => void loadWorkspace());
    });
    return () => {
      cancelAnimationFrame(frame);
      active = false;
      unsubscribe?.();
    };
  }, [attempt]);

  return <>
    {workspace ? (
      <BrowserWorkspace workspace={workspace} setWorkspace={updateWorkspace} closing={closing} onClose={() => setClosing(true)} />
    ) : (
      <div className="startupState">
        <header className="titlebar"><WindowControls onClose={() => setClosing(true)} /></header>
        <main role={startupError ? 'alert' : 'status'}>
          <div className="brandMark"><Box size={32} aria-hidden="true" /></div>
          <h1>{startupError ? '工作区加载失败' : '正在加载工作区…'}</h1>
          {startupError ? (
            <button onClick={() => { setStartupError(false); setAttempt(attempt + 1); }}>重新加载</button>
          ) : <>
            <p>正在恢复容器和标签页，请稍候</p>
            <div className="startupProgress" aria-hidden="true" />
          </>}
        </main>
      </div>
    )}
    <dialog ref={closeDialog} className="exitDialog" aria-labelledby="exit-title" aria-describedby="exit-description"
      onCancel={() => setClosing(false)}>
      <header>
        <span><PanelsTopLeft size={22} aria-hidden="true" /></span>
        <h2 id="exit-title">确定关闭窗口？</h2>
      </header>
      <p id="exit-description">{workspace
        ? <>将关闭 {workspace.containers.length} 个容器中的 {workspace.tabs.length} 个标签页。<br />网页中未保存的内容可能会丢失。</>
        : '将退出当前工作区。'}</p>
      <div className="dialogActions">
        <button type="button" onClick={() => setClosing(false)}>取消</button>
        <button type="button" className="primaryAction" onClick={() => void window.multiBrowser.confirmWindowClose()}>确认关闭</button>
      </div>
    </dialog>
  </>;
}

function BrowserWorkspace({ workspace, setWorkspace, closing, onClose }: {
  workspace: WorkspaceState; setWorkspace: Dispatch<SetStateAction<WorkspaceState>>; closing: boolean; onClose: () => void;
}) {
  const refreshState = workspace.globalRefresh;
  const [addressValue, setAddressValue] = useState(DEFAULT_HOME_URL);
  const [containerSearch, setContainerSearch] = useState('');
  const [editingGroupId, setEditingGroupId] = useState<string | null>(null);
  const [editingGroupName, setEditingGroupName] = useState('');
  const [editingContainerId, setEditingContainerId] = useState<string | null>(null);
  const [editingContainerName, setEditingContainerName] = useState('');
  const [bookmarkPanelOpen, setBookmarkPanelOpen] = useState(false);
  const [downloadPanelOpen, setDownloadPanelOpen] = useState(false);
  const [downloads, setDownloads] = useState<DownloadItemState[]>([]);
  const [extensionMenuOpen, setExtensionMenuOpen] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [updateOpen, setUpdateOpen] = useState(false);
  const update = useUpdateStatus();
  const [containerSwitcherOpen, setContainerSwitcherOpen] = useState(false);
  const [internalPage, setInternalPage] = useState<InternalPage>('browser');
  const [extensionSearch, setExtensionSearch] = useState('');
  const [extensionDetailsId, setExtensionDetailsId] = useState<string | null>(null);
  const [extensionDetails, setExtensionDetails] = useState<ExtensionDetails | null>(null);
  const [permissionDetailsContainerId, setPermissionDetailsContainerId] = useState<string | null>(null);
  const [networkIssues, setNetworkIssues] = useState<Record<string, string>>({});
  useEffect(() => {
    let current = true;
    const unsubscribe = window.multiBrowser.onNetworkIssuesChanged((issues) => {
      current = false;
      setNetworkIssues(issues);
    });
    void window.multiBrowser.networkIssues().then((issues) => { if (current) setNetworkIssues(issues); });
    return () => { current = false; unsubscribe(); };
  }, []);
  const [networkContainer, setNetworkContainer] = useState<Container | 'library' | null>(null);
  const [addressFocused, setAddressFocused] = useState(false);
  const [selectedAddressSuggestionIndex, setSelectedAddressSuggestionIndex] = useState<number | null>(null);
  const [groupMenuId, setGroupMenuId] = useState<string | null>(null);
  const [containerMenuId, setContainerMenuId] = useState<string | null>(null);
  const sleepMarkers = useSleepMarkers();
  const [bookmarkAnchor, setBookmarkAnchor] = useState<HTMLButtonElement | null>(null);
  const [noteDialogContainerId, setNoteDialogContainerId] = useState<string | null>(null);
  const [confirmAction, setConfirmAction] = useState<ConfirmAction | null>(null);
  const [createDialog, setCreateDialog] = useState<CreateDialog | null>(null);
  const [refreshConfirmOpen, setRefreshConfirmOpen] = useState(false);
  const [refreshDialogStarted, setRefreshDialogStarted] = useState(false);
  const [refreshStartPending, setRefreshStartPending] = useState(false);
  const [viewportPresetMenuOpen, setViewportPresetMenuOpen] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [newContainerName, setNewContainerName] = useState('');
  const [newContainerColor, setNewContainerColor] = useState(containerColorChoices[0]);
  const [newContainerGroupId, setNewContainerGroupId] = useState('');
  const [operationToast, setOperationToast] = useState<string | null>(null);
  const webContentsHostRef = useRef<HTMLDivElement | null>(null);
  const contentStageRef = useRef<HTMLDivElement | null>(null);
  const viewportScrollAreaRef = useRef<HTMLDivElement | null>(null);
  const sidebarSearchRef = useRef<HTMLInputElement | null>(null);
  const addressInputRef = useRef<HTMLInputElement | null>(null);
  const lastFloatingTriggerPointerAtRef = useRef(0);

  const closeTransientFloatingUi = useCallback(() => {
    setAddressFocused(false);
    setSelectedAddressSuggestionIndex(null);
    setBookmarkPanelOpen(false);
    setDownloadPanelOpen(false);
    setExtensionMenuOpen(false);
    setMoreMenuOpen(false);
    setContainerSwitcherOpen(false);
    setViewportPresetMenuOpen(false);
    setGroupMenuId(null);
    setContainerMenuId(null);
    setBookmarkAnchor(null);
    setNoteDialogContainerId(null);
  }, []);

  useEffect(() => {
    return window.multiBrowser?.onContentFocused?.(() => {
      if (Date.now() - lastFloatingTriggerPointerAtRef.current < floatingTriggerFocusGraceMs) {
        return;
      }
      closeTransientFloatingUi();
    });
  }, [closeTransientFloatingUi]);

  useEffect(() => {
    const recordFloatingTriggerPointer = (event: PointerEvent): void => {
      if (isTransientFloatingTriggerTarget(event.target)) {
        lastFloatingTriggerPointerAtRef.current = Date.now();
      }
    };

    document.addEventListener('pointerdown', recordFloatingTriggerPointer, true);

    return () => {
      document.removeEventListener('pointerdown', recordFloatingTriggerPointer, true);
    };
  }, []);

  const activeContainer = useMemo(
    () => workspace.containers.find((container) => container.id === workspace.activeContainerId) ?? workspace.containers[0],
    [workspace]
  );
  const profilesById = useMemo(() => new Map(workspace.networkProfiles.map((item) => [item.id, item])), [workspace.networkProfiles]);
  const activeIssue = networkIssues[activeContainer.id];
  const bookmarkContainer = bookmarkAnchor && containerMenuId
    ? workspace.containers.find((item) => item.id === containerMenuId) : activeContainer;
  const bookmarkTab = workspace.tabs.find((tab) => bookmarkContainer && tab.id === workspace.activeTabByContainer[bookmarkContainer.id]);
  const activeProfile = activeContainer.networkProfileId ? profilesById.get(activeContainer.networkProfileId) : undefined;
  const connection = activeContainer.networkProfileId ? activeProfile?.profile : activeContainer.network;
  const protocol = connection?.mode === 'ssh' ? 'ssh' : connection?.mode === 'proxy' ? connection.protocol : undefined;
  const tabCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const tab of workspace.tabs) counts.set(tab.containerId, (counts.get(tab.containerId) ?? 0) + 1);
    return counts;
  }, [workspace.tabs]);
  const activeTabs = workspace.tabs.filter((tab) => tab.containerId === activeContainer.id);
  const activeTab = activeTabs.find((tab) => tab.id === workspace.activeTabByContainer[activeContainer.id]) ?? activeTabs[0];
  const activeDevTools = activeTab?.devTools ?? activeContainer.devTools;
  const activeGroup = workspace.groups.find((group) => group.id === activeContainer.groupId);
  const activeViewport = activeContainer.viewport;
  const activeViewportPreset = getViewportPreset(activeViewport);
  const pinnedToolbarExtensions = workspace.extensions.filter(
    (extension) =>
      isExtensionAvailableForContainer(extension, activeContainer.id) &&
      extension.pinned &&
      extension.runtimeExtensionId &&
      extension.action?.defaultPopup
  );
  const permissionDetailsContainer =
    workspace.containers.find((container) => container.id === permissionDetailsContainerId) ?? null;
  const noteDialogContainer = workspace.containers.find((container) => container.id === noteDialogContainerId) ?? null;
  const renderedViewportWidth = Math.round(activeViewport.width * activeViewport.scale);
  const renderedViewportHeight = Math.round(activeViewport.height * activeViewport.scale);
  const viewportFrameStyle = activeViewport.fitToWindow
    ? { height: '100%', maxWidth: 'none', width: '100%' }
    : { height: renderedViewportHeight, maxWidth: 'none', width: renderedViewportWidth };
  const viewportScrollAreaStyle = activeViewport.fitToWindow
    ? { height: '100%', width: '100%' }
    : { height: '100%', maxWidth: '100%', width: renderedViewportWidth };
  const viewportDisplayModeLabel = activeViewport.fitToWindow ? '填满' : '固定';
  const viewportDisplayModeValue = activeViewport.fitToWindow ? 'fit' : 'fixed';
  const [viewportChoiceOpen, setViewportChoiceOpen] = useState(false);
  const viewportDisplayModeAriaLabel = `视口显示模式：${activeViewport.fitToWindow ? '填满窗口' : '固定尺寸'}`;
  const selectedTabRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    selectedTabRef.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [activeTab?.id]);

  const sidebarCollapsed = false;
  const sidebarWidth = workspace.ui.sidebarWidth;
  const addressSuggestions = useMemo(() => {
    const query = addressValue.trim().toLocaleLowerCase();
    if (!query || internalPage !== 'browser') {
      return [];
    }
    return workspace.urlHistory
      .filter((entry) => {
        const haystack = `${entry.title} ${entry.url}`.toLocaleLowerCase();
        return haystack.includes(query);
      })
      .slice(0, 8);
  }, [addressValue, internalPage, workspace.urlHistory]);
  const showAddressSuggestions = addressFocused && addressSuggestions.length > 0;
  const hasOpenFloatingUi =
    closing ||
    internalPage !== 'browser' ||
    showAddressSuggestions ||
    bookmarkPanelOpen ||
    downloadPanelOpen ||
    extensionMenuOpen ||
    moreMenuOpen ||
    settingsOpen ||
    passwordOpen ||
    updateOpen ||
    containerSwitcherOpen ||
    viewportPresetMenuOpen ||
    viewportChoiceOpen ||
    confirmAction !== null ||
    createDialog !== null ||
    refreshConfirmOpen ||
    extensionDetails !== null ||
    permissionDetailsContainerId !== null ||
    networkContainer !== null ||
    noteDialogContainerId !== null ||
    groupMenuId !== null ||
    containerMenuId !== null;

  useLayoutEffect(() => {
    void window.multiBrowser?.layoutSetShellOverlay(hasOpenFloatingUi);
    return () => {
      if (hasOpenFloatingUi) {
        void window.multiBrowser?.layoutSetShellOverlay(false);
      }
    };
  }, [hasOpenFloatingUi]);

  useEffect(() => {
    if (!hasOpenFloatingUi) {
      return;
    }

    const closeOnOutsidePointer = (event: PointerEvent): void => {
      if (isTransientFloatingUiTarget(event.target)) {
        return;
      }
      closeTransientFloatingUi();
    };
    const closeOnEscape = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && !event.isComposing) {
        closeTransientFloatingUi();
      }
    };

    document.addEventListener('pointerdown', closeOnOutsidePointer, true);
    document.addEventListener('keydown', closeOnEscape, true);

    return () => {
      document.removeEventListener('pointerdown', closeOnOutsidePointer, true);
      document.removeEventListener('keydown', closeOnEscape, true);
    };
  }, [closeTransientFloatingUi, hasOpenFloatingUi]);

  const sidebarGroupViews = useMemo(() => {
    const query = containerSearch.trim().toLocaleLowerCase();
    return [...workspace.groups]
      .sort((first, second) => first.order - second.order)
      .map((group) => {
        const groupContainers = workspace.containers
          .filter((container) => container.groupId === group.id)
          .sort((first, second) => first.order - second.order);
        const containers =
          query.length === 0 || group.name.toLocaleLowerCase().includes(query)
            ? groupContainers
            : groupContainers.filter((container) =>
                `${container.name} ${container.note ?? ''}`.toLocaleLowerCase().includes(query)
              );
        return { group, containers };
      })
      .filter((item) => query.length === 0 || item.containers.length > 0 || item.group.name.toLocaleLowerCase().includes(query));
  }, [containerSearch, workspace.containers, workspace.groups]);
  const containerSwitcherGroups = useMemo(
    () =>
      [...workspace.groups]
        .sort((first, second) => first.order - second.order)
        .map((group) => ({
          group,
          containers: workspace.containers
            .filter((container) => container.groupId === group.id)
            .sort((first, second) => first.order - second.order)
        }))
        .filter((item) => item.containers.length > 0),
    [workspace.containers, workspace.groups]
  );
  useEffect(() => {
    const addressHasDomFocus = document.activeElement === addressInputRef.current;
    if (internalPage === 'browser' && !addressFocused && !addressHasDomFocus) {
      setAddressValue(activeTab?.url ?? DEFAULT_HOME_URL);
    }
  }, [activeTab?.url, addressFocused, internalPage]);

  useEffect(() => {
    setSelectedAddressSuggestionIndex(null);
  }, [addressSuggestions.length, addressValue]);

  useEffect(() => {
    return window.multiBrowser?.onDownloadsUpdated?.((items) => setDownloads(items));
  }, []);

  useEffect(() => {
    if (!downloadPanelOpen) {
      return;
    }

    void refreshDownloads();
    const intervalId = window.setInterval(() => {
      void refreshDownloads();
    }, 500);

    return () => window.clearInterval(intervalId);
  }, [downloadPanelOpen]);

  useEffect(() => {
    const runCommand = (command: BrowserCommand): void => {
      switch (command) {
        case 'address':
          addressInputRef.current?.focus();
          addressInputRef.current?.select();
          break;
        case 'searchContainers':
          sidebarSearchRef.current?.focus();
          sidebarSearchRef.current?.select();
          break;
        case 'newTab': void createActiveTab(); break;
        case 'closeTab': if (activeTab) void closeTab(activeTab.id); break;
        case 'reload': void window.multiBrowser.reloadActiveTab(); break;
        case 'back': void window.multiBrowser.navigateBackActiveTab(); break;
        case 'forward': void window.multiBrowser.navigateForwardActiveTab(); break;
        case 'bookmark': void createActiveBookmark(); break;
        case 'devtools': void toggleActiveDevTools(); break;
      }
    };
    const handleShortcut = (event: KeyboardEvent): void => {
      if (event.isComposing || closing || passwordOpen || updateOpen) return;
      if (event.key === 'F12') {
        event.preventDefault();
        void toggleDevToolsFromF12();
        return;
      }
      const command = getBrowserCommand(event, isMac);
      if (command) {
        event.preventDefault();
        runCommand(command);
      }
    };
    const unsubscribe = window.multiBrowser.onBrowserCommand(runCommand);
    window.addEventListener('keydown', handleShortcut);
    return () => {
      unsubscribe();
      window.removeEventListener('keydown', handleShortcut);
    };
  }, [activeContainer, activeTab, closing, passwordOpen, updateOpen]);

  const lastBounds = useRef<NativeContentBounds | null>(null);
  const reportNativeContentBounds = useCallback((): void => {
    const host = webContentsHostRef.current;
    if (!host) {
      return;
    }
    const bounds = getNativeContentBounds(host);
    const last = lastBounds.current;
    if (last && last.x === bounds.x && last.y === bounds.y && last.width === bounds.width && last.height === bounds.height) return;
    lastBounds.current = bounds;
    void window.multiBrowser?.layoutSetContentBounds(bounds);
  }, []);

  useEffect(() => {
    const host = webContentsHostRef.current;
    const scrollArea = viewportScrollAreaRef.current;
    if (!host) {
      return;
    }

    const observer = new ResizeObserver(reportNativeContentBounds);
    observer.observe(host);
    if (scrollArea) {
      observer.observe(scrollArea);
    }
    scrollArea?.addEventListener('scroll', reportNativeContentBounds, { passive: true });
    window.addEventListener('resize', reportNativeContentBounds);
    window.requestAnimationFrame(reportNativeContentBounds);

    return () => {
      observer.disconnect();
      scrollArea?.removeEventListener('scroll', reportNativeContentBounds);
      window.removeEventListener('resize', reportNativeContentBounds);
    };
  }, [
    activeContainer.id,
    activeTab?.id,
    sidebarCollapsed,
    sidebarWidth,
    showAddressSuggestions,
    bookmarkPanelOpen,
    downloadPanelOpen,
    extensionMenuOpen,
    moreMenuOpen,
    containerSwitcherOpen,
    viewportPresetMenuOpen,
    createDialog,
    confirmAction,
    refreshConfirmOpen,
    extensionDetailsId,
    groupMenuId,
    containerMenuId,
    permissionDetailsContainerId,
    reportNativeContentBounds
  ]);

  useEffect(() => {
    const stage = contentStageRef.current;
    const scrollArea = viewportScrollAreaRef.current;
    if (!stage || !scrollArea || internalPage !== 'browser') {
      return;
    }

    const alignViewportToContentEdge = (): void => {
      if (stage.scrollLeft !== 0 || stage.scrollTop !== 0) {
        stage.scrollTo({ left: 0, top: 0 });
      }
      if (scrollArea.scrollLeft !== 0 || scrollArea.scrollTop !== 0) {
        scrollArea.scrollTo({ left: 0, top: 0 });
      }
      reportNativeContentBounds();
    };

    let secondFrame = 0;
    const firstFrame = window.requestAnimationFrame(() => {
      alignViewportToContentEdge();
      secondFrame = window.requestAnimationFrame(alignViewportToContentEdge);
    });

    return () => {
      window.cancelAnimationFrame(firstFrame);
      if (secondFrame) {
        window.cancelAnimationFrame(secondFrame);
      }
    };
  }, [
    activeContainer.id,
    activeTab?.id,
    activeViewport.fitToWindow,
    activeViewport.height,
    activeViewport.rotated,
    activeViewport.scale,
    activeViewport.width,
    internalPage,
    reportNativeContentBounds,
    sidebarCollapsed,
    sidebarWidth
  ]);

  async function activateContainer(containerId: string): Promise<void> {
    setInternalPage('browser');
    setContainerSwitcherOpen(false);
    const updated = await window.multiBrowser?.activateContainer(containerId);
    if (updated) {
      setWorkspace(updated);
    }
  }

  function openNewGroupDialog(): void {
    setNewGroupName('');
    setCreateDialog({ type: 'group' });
  }

  async function confirmCreateGroup(): Promise<void> {
    const updated = await window.multiBrowser?.createGroup(newGroupName);
    if (updated) {
      setWorkspace(updated);
      setCreateDialog(null);
    }
  }

  async function setGroupCollapsed(groupId: string, collapsed: boolean): Promise<void> {
    const updated = await window.multiBrowser?.setGroupCollapsed(groupId, collapsed);
    if (updated) {
      setWorkspace(updated);
    }
  }

  function beginRenameGroup(group: ContainerGroup): void {
    setGroupMenuId(null);
    setEditingGroupId(group.id);
    setEditingGroupName(group.name);
  }

  async function commitRenameGroup(group: ContainerGroup, name = editingGroupName): Promise<void> {
    const normalized = name.trim();
    setEditingGroupId(null);
    if (!normalized || normalized === group.name) {
      return;
    }
    const updated = await window.multiBrowser?.renameGroup(group.id, normalized);
    if (updated) {
      setWorkspace(updated);
    }
  }

  function openNewContainerDialog(groupId: string): void {
    setNewContainerName('');
    setNewContainerColor(containerColorChoices[0]);
    setNewContainerGroupId(groupId);
    setCreateDialog({ type: 'container', groupId });
  }

  async function confirmCreateContainer(): Promise<void> {
    const targetGroupId = newContainerGroupId || activeContainer.groupId;
    const updated = await window.multiBrowser?.createContainer({
      groupId: targetGroupId,
      name: newContainerName,
      color: newContainerColor
    });
    if (updated) {
      setWorkspace(updated);
      setCreateDialog(null);
    }
  }

  function beginRenameContainer(container: Container): void {
    setContainerMenuId(null);
    setEditingContainerId(container.id);
    setEditingContainerName(container.name);
  }

  async function commitRenameContainer(container: Container, name = editingContainerName): Promise<void> {
    const normalized = name.trim();
    setEditingContainerId(null);
    if (!normalized || normalized === container.name) {
      return;
    }
    const updated = await window.multiBrowser?.renameContainer(container.id, normalized);
    if (updated) {
      setWorkspace(updated);
    }
  }

  function openContainerNoteDialog(container: Container): void {
    setContainerMenuId(null);
    setNoteDialogContainerId(container.id);
  }

  async function saveContainerNote(container: Container, note: string): Promise<void> {
    const updated = await window.multiBrowser?.updateContainerNotes(container.id, note);
    if (updated) {
      setWorkspace(updated);
      setNoteDialogContainerId(null);
      setOperationToast(note.trim() ? `已保存备注：${container.name}` : `已清空备注：${container.name}`);
    }
  }

  async function moveContainerToGroup(container: Container, groupId: string): Promise<void> {
    const targetGroup = workspace.groups.find((group) => group.id === groupId);
    setContainerMenuId(null);
    const updated = await window.multiBrowser?.moveContainerToGroup(container.id, groupId);
    if (updated) {
      setWorkspace(updated);
      setOperationToast(`已移动容器 ${container.name} 到分组：${targetGroup?.name ?? groupId}`);
    }
  }

  function toggleGroupMenu(groupId: string): void {
    const shouldOpen = groupMenuId !== groupId;
    closeTransientFloatingUi();
    if (shouldOpen) {
      setGroupMenuId(groupId);
    }
  }

  function toggleContainerMenu(containerId: string): void {
    const shouldOpen = containerMenuId !== containerId;
    closeTransientFloatingUi();
    if (shouldOpen) {
      setContainerMenuId(containerId);
    }
  }

  async function reorderGroup(group: ContainerGroup, direction: 'up' | 'down'): Promise<void> {
    const orderedGroups = [...workspace.groups].sort((first, second) => first.order - second.order);
    const currentIndex = orderedGroups.findIndex((item) => item.id === group.id);
    const targetIndex = direction === 'up' ? currentIndex - 1 : currentIndex + 1;
    if (currentIndex < 0 || targetIndex < 0 || targetIndex >= orderedGroups.length) {
      return;
    }
    const nextGroups = [...orderedGroups];
    [nextGroups[currentIndex], nextGroups[targetIndex]] = [nextGroups[targetIndex], nextGroups[currentIndex]];
    setGroupMenuId(null);
    const updated = await window.multiBrowser?.reorderGroups(nextGroups.map((item) => item.id));
    if (updated) {
      setWorkspace(updated);
    }
  }

  async function reorderContainer(container: Container, direction: ContainerDestination): Promise<void> {
    const orderedContainers = workspace.containers
      .filter((item) => item.groupId === container.groupId)
      .sort((first, second) => first.order - second.order);
    const currentIndex = orderedContainers.findIndex((item) => item.id === container.id);
    if (currentIndex < 0) return;
    const nextContainers = orderedContainers.filter((item) => item.id !== container.id);
    let targetIndex: number;
    if (typeof direction === 'string') {
      targetIndex = currentIndex + (direction === 'up' ? -1 : 1);
    } else {
      const anchor = nextContainers.findIndex((item) => item.id === direction.id);
      if (anchor < 0) return;
      targetIndex = anchor + (direction.after ? 1 : 0);
    }
    if (targetIndex < 0 || targetIndex > nextContainers.length || targetIndex === currentIndex) return;
    nextContainers.splice(targetIndex, 0, container);
    setContainerMenuId(null);
    const updated = await window.multiBrowser?.reorderContainers(container.groupId, nextContainers.map((item) => item.id));
    if (updated) {
      setWorkspace(updated);
    }
  }

  async function runGlobalRefresh(): Promise<void> {
    setRefreshDialogStarted(true);
    setRefreshStartPending(true);
    try {
      const updated = await window.multiBrowser?.refreshAllTabs();
      if (updated) {
        setWorkspace(updated);
      }
    } finally {
      setRefreshStartPending(false);
    }
  }

  function openGlobalRefreshDialog(): void {
    setRefreshDialogStarted(refreshState?.running === true);
    setRefreshStartPending(false);
    setRefreshConfirmOpen(true);
  }

  function closeGlobalRefreshDialog(): void {
    setRefreshConfirmOpen(false);
    setRefreshDialogStarted(false);
    setRefreshStartPending(false);
  }

  function requestClearContainer(container: Container): void {
    setContainerMenuId(null);
    setConfirmAction({ type: 'clear', containerId: container.id, containerName: container.name });
  }

  function requestDeleteContainer(container: Container): void {
    setContainerMenuId(null);
    setConfirmAction({ type: 'delete', containerId: container.id, containerName: container.name });
  }

  function requestDeleteGroup(group: ContainerGroup): void {
    setGroupMenuId(null);
    const containerCount = workspace.containers.filter((container) => container.groupId === group.id).length;
    if (containerCount > 0) {
      setOperationToast(`请先移动或删除分组内的容器：${group.name}`);
      return;
    }
    setConfirmAction({ type: 'delete-group', groupId: group.id, groupName: group.name });
  }

  async function confirmDangerousAction(): Promise<void> {
    if (!confirmAction) {
      return;
    }

    const updated =
      confirmAction.type === 'clear'
        ? await window.multiBrowser?.clearContainerData(confirmAction.containerId)
        : confirmAction.type === 'delete'
          ? await window.multiBrowser?.deleteContainer(confirmAction.containerId)
          : await window.multiBrowser?.deleteGroup(confirmAction.groupId);
    if (updated) {
      setWorkspace(updated);
      setOperationToast(
        confirmAction.type === 'clear'
          ? `已清空容器数据：${confirmAction.containerName}`
          : confirmAction.type === 'delete'
            ? `已删除容器：${confirmAction.containerName}`
            : `已删除分组：${confirmAction.groupName}`
      );
    }
    setConfirmAction(null);
  }

  async function createActiveBookmark(): Promise<void> {
    try {
      const updated = await window.multiBrowser?.createActiveBookmark();
      if (updated) {
        setWorkspace(updated);
        setBookmarkPanelOpen(true);
        setOperationToast('已收藏当前页面');
      }
    } catch (error) {
      setOperationToast(`收藏失败：${getErrorMessage(error)}`);
    }
  }

  async function createBookmark(input: { title: string; url: string; containerId?: string; favicon?: string }): Promise<boolean> {
    try {
      const updated = await window.multiBrowser?.createBookmark(input);
      if (updated) {
        setWorkspace(updated);
        setOperationToast('已新增收藏');
        return true;
      }
    } catch (error) {
      setOperationToast(`新增收藏失败：${getErrorMessage(error)}`);
    }
    return false;
  }

  async function updateBookmarkItem(bookmark: Bookmark, input: { title: string; url: string }): Promise<boolean> {
    try {
      const updated = await window.multiBrowser?.updateBookmark(bookmark.id, input);
      if (updated) {
        setWorkspace(updated);
        setOperationToast('已更新收藏');
        return true;
      }
    } catch (error) {
      setOperationToast(`更新收藏失败：${getErrorMessage(error)}`);
    }
    return false;
  }

  async function deleteBookmarkItem(bookmark: Bookmark): Promise<boolean> {
    try {
      const updated = await window.multiBrowser?.deleteBookmark(bookmark.id);
      if (updated) {
        setWorkspace(updated);
        setOperationToast(`已删除收藏：${bookmark.title}`);
        return true;
      }
    } catch (error) {
      setOperationToast(`删除收藏失败：${getErrorMessage(error)}`);
    }
    return false;
  }

  async function openBookmark(bookmark: Bookmark): Promise<void> {
    const updated = await window.multiBrowser?.openBookmark(bookmark.id, bookmarkContainer?.id, !!bookmarkAnchor);
    if (updated) {
      setWorkspace(updated);
      closeTransientFloatingUi();
    }
  }

  async function refreshDownloads(): Promise<void> {
    const items = await window.multiBrowser?.listDownloads();
    if (items) {
      setDownloads(items);
    }
  }

  function toggleDownloadPanel(): void {
    const shouldOpen = !downloadPanelOpen;
    closeTransientFloatingUi();
    if (shouldOpen) {
      void refreshDownloads();
      setDownloadPanelOpen(true);
    }
  }

  function toggleBookmarkPanel(): void {
    const shouldOpen = !bookmarkPanelOpen;
    closeTransientFloatingUi();
    if (shouldOpen) {
      setBookmarkPanelOpen(true);
    }
  }

  function toggleMoreMenu(): void {
    const shouldOpen = !moreMenuOpen;
    closeTransientFloatingUi();
    if (shouldOpen) {
      setMoreMenuOpen(true);
    }
  }

  function toggleExtensionMenu(): void {
    const shouldOpen = !extensionMenuOpen;
    closeTransientFloatingUi();
    if (shouldOpen) {
      setExtensionMenuOpen(true);
    }
  }

  function toggleContainerSwitcher(): void {
    const shouldOpen = !containerSwitcherOpen;
    closeTransientFloatingUi();
    if (shouldOpen) {
      setContainerSwitcherOpen(true);
    }
  }

  function toggleViewportPresetMenu(): void {
    const shouldOpen = !viewportPresetMenuOpen;
    closeTransientFloatingUi();
    if (shouldOpen) {
      setViewportPresetMenuOpen(true);
    }
  }

  async function createTabFromMenu(): Promise<void> {
    closeTransientFloatingUi();
    await createActiveTab();
  }

  function openExtensionsFromMenu(): void {
    closeTransientFloatingUi();
    setInternalPage('extensions');
    setAddressValue('mb://extensions');
  }

  function closeInternalPage(): void {
    setInternalPage('browser');
    setAddressValue(activeTab?.url ?? DEFAULT_HOME_URL);
  }

  async function installUnpackedExtension(): Promise<void> {
    const updated = await window.multiBrowser?.installUnpackedExtension();
    if (updated) {
      setWorkspace(updated);
    }
  }

  async function installZipExtension(): Promise<void> {
    const updated = await window.multiBrowser?.installZipExtension();
    if (updated) {
      setWorkspace(updated);
    }
  }

  async function setExtensionEnabled(extension: ExtensionInstall, enabled: boolean): Promise<void> {
    const updated = await window.multiBrowser?.setExtensionEnabled(extension.id, enabled);
    if (updated) {
      setWorkspace(updated);
    }
  }

  async function setExtensionPinned(extension: ExtensionInstall, pinned: boolean): Promise<void> {
    const updated = await window.multiBrowser?.setExtensionPinned(extension.id, pinned);
    if (updated) {
      setWorkspace(updated);
    }
  }

  async function setExtensionScope(extension: ExtensionInstall, scope: ExtensionInstallScope): Promise<void> {
    const updated = await window.multiBrowser?.setExtensionScope(extension.id, scope);
    if (updated) {
      setWorkspace(updated);
      await showExtensionDetails(extension.id);
    }
  }

  async function removeExtension(extension: ExtensionInstall): Promise<void> {
    const updated = await window.multiBrowser?.removeExtension(extension.id);
    if (updated) {
      setWorkspace(updated);
      if (extensionDetailsId === extension.id) {
        setExtensionDetailsId(null);
        setExtensionDetails(null);
      }
    }
  }

  async function showExtensionDetails(extensionId: string): Promise<void> {
    const details = await window.multiBrowser?.getExtensionDetails(extensionId);
    if (details) {
      setExtensionDetails(details);
      setExtensionDetailsId(extensionId);
      return;
    }
    const fallback = workspace.extensions.find((extension) => extension.id === extensionId);
    if (fallback) {
      setExtensionDetails({ ...fallback, debugTargets: [] });
      setExtensionDetailsId(extensionId);
    }
  }

  async function reloadExtensions(): Promise<void> {
    const result = await window.multiBrowser?.reloadExtensions();
    if (!result) {
      return;
    }
    if (result.workspace) {
      setWorkspace(result.workspace);
      if (extensionDetailsId) {
        const details = await window.multiBrowser?.getExtensionDetails(extensionDetailsId);
        setExtensionDetails(details ?? null);
      }
    }
    if (result.failed.length > 0) {
      setOperationToast(`扩展更新失败：${result.failed.map((item) => item.name).join('、')}`);
      return;
    }
    if (result.reloaded.length === 0) {
      setOperationToast('没有可更新的已启用扩展');
      return;
    }
    setOperationToast(`已更新扩展：${result.reloaded.join('、')}`);
  }

  async function openExtensionPopup(extension: ExtensionInstall): Promise<void> {
    const result = await window.multiBrowser?.openExtensionPopup(extension.id);
    if (!result?.ok) {
      setOperationToast(`无法打开扩展：${extension.name}`);
    }
  }

  async function openExtensionDebugTarget(extension: ExtensionInstall, target: ExtensionDebugTargetType): Promise<void> {
    const result = await window.multiBrowser?.openExtensionDebugTarget(extension.id, target);
    if (!result?.ok) {
      setOperationToast(`无法打开调试目标：${result?.reason ?? extension.name}`);
    }
  }

  async function toggleActiveDevTools(): Promise<void> {
    const updated = await window.multiBrowser?.toggleActiveDevTools();
    if (updated) {
      setWorkspace(updated);
    }
  }

  async function updateActiveDevTools(input: DevToolsUpdate): Promise<void> {
    const updated = await window.multiBrowser?.setActiveDevTools(input);
    if (updated) {
      setWorkspace(updated);
    }
  }

  async function openActiveDevTools(dock: DevToolsDock): Promise<void> {
    if (activeDevTools.open && activeDevTools.dock === dock) {
      await updateActiveDevTools({ open: false });
      return;
    }

    await updateActiveDevTools({ open: true, dock });
  }

  async function toggleDevToolsFromF12(): Promise<void> {
    if (activeDevTools.open) {
      await updateActiveDevTools({ open: false });
      return;
    }
    await updateActiveDevTools({ open: true, dock: 'right' });
  }

  function toggleDevToolsFromMenu(): void {
    closeTransientFloatingUi();
    void toggleActiveDevTools();
  }

  function openGlobalRefreshFromMenu(): void {
    closeTransientFloatingUi();
    openGlobalRefreshDialog();
  }

  async function openDownload(download: DownloadItemState): Promise<void> {
    await window.multiBrowser?.openDownload(download.id);
    await refreshDownloads();
  }

  async function showDownloadInFolder(download: DownloadItemState): Promise<void> {
    await window.multiBrowser?.showDownloadInFolder(download.id);
    await refreshDownloads();
  }

  async function cancelDownload(download: DownloadItemState): Promise<void> {
    await window.multiBrowser?.cancelDownload(download.id);
    await refreshDownloads();
  }

  async function createActiveTab(): Promise<void> {
    setInternalPage('browser');
    const updated = await window.multiBrowser?.createActiveTab();
    if (updated) {
      setWorkspace(updated);
    }
  }

  async function activateTab(tabId: string): Promise<void> {
    setInternalPage('browser');
    const updated = await window.multiBrowser?.activateTab(tabId);
    if (updated) {
      setWorkspace(updated);
    }
  }

  async function closeTab(tabId: string): Promise<void> {
    const updated = await window.multiBrowser?.closeTab(tabId);
    if (updated) {
      setWorkspace(updated);
    }
  }

  async function submitNavigation(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!addressValue.trim()) return;
    if (
      showAddressSuggestions &&
      selectedAddressSuggestionIndex !== null &&
      addressSuggestions[selectedAddressSuggestionIndex]
    ) {
      await openAddressSuggestion(addressSuggestions[selectedAddressSuggestionIndex]);
      return;
    }
    await navigateAddressValue(addressValue);
  }

  async function navigateAddressValue(value: string): Promise<void> {
    if (value.trim().toLocaleLowerCase() === 'mb://extensions') {
      setInternalPage('extensions');
      setAddressValue('mb://extensions');
      return;
    }
    setInternalPage('browser');
    setAddressFocused(false);
    addressInputRef.current?.blur();
    const updated = await window.multiBrowser?.navigateActiveTab(value);
    if (updated) {
      setWorkspace(updated);
    }
  }

  async function openAddressSuggestion(entry: UrlHistoryEntry): Promise<void> {
    setAddressValue(entry.url);
    setAddressFocused(false);
    await navigateAddressValue(entry.url);
  }

  function handleAddressKeyDown(event: ReactKeyboardEvent<HTMLInputElement>): void {
    if (event.nativeEvent.isComposing || !addressSuggestions.length) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setAddressFocused(true);
      setSelectedAddressSuggestionIndex((current) =>
        current === null ? 0 : Math.min(current + 1, addressSuggestions.length - 1)
      );
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      setAddressFocused(true);
      setSelectedAddressSuggestionIndex((current) =>
        current === null ? addressSuggestions.length - 1 : Math.max(current - 1, 0)
      );
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      setSelectedAddressSuggestionIndex(null);
      setAddressFocused(false);
    }
  }

  async function navigateHome(): Promise<void> {
    setInternalPage('browser');
    const updated = await window.multiBrowser?.navigateActiveTab(DEFAULT_HOME_URL);
    if (updated) {
      setWorkspace(updated);
    }
  }

  async function updateActiveViewport(input: ViewportUpdate): Promise<void> {
    const updated = await window.multiBrowser?.updateActiveViewport(input);
    if (updated) {
      setWorkspace(updated);
    }
  }

  async function updateUi(input: UiPreferencesUpdate): Promise<void> {
    const updated = await window.multiBrowser?.updateUiPreferences(input);
    if (updated) {
      setWorkspace(updated);
    }
  }

  async function applyViewportPreset(preset: ViewportPreset): Promise<void> {
    setViewportPresetMenuOpen(false);
    await updateActiveViewport({
      presetId: preset.id,
      width: preset.width,
      height: preset.height,
      rotated: false,
      fitToWindow: false
    });
  }

  async function changeViewportDisplayMode(value: string): Promise<void> {
    const nextFitToWindow = value === 'fit';
    if (nextFitToWindow !== activeViewport.fitToWindow) {
      await updateActiveViewport({ fitToWindow: nextFitToWindow });
    }
  }

  function startSidebarResize(event: ReactPointerEvent<HTMLDivElement>): void {
    event.preventDefault();
    const pointerId = event.pointerId;
    const startX = event.clientX;
    const startWidth = sidebarWidth;
    event.currentTarget.setPointerCapture(pointerId);

    const handlePointerMove = (moveEvent: PointerEvent): void => {
      const nextWidth = clamp(startWidth + moveEvent.clientX - startX, minSidebarWidth, maxSidebarWidth);
      setWorkspace((current) => ({
        ...current,
        ui: {
          ...current.ui,
          sidebarWidth: nextWidth
        }
      }));
    };

    const handlePointerUp = (upEvent: PointerEvent): void => {
      const nextWidth = clamp(startWidth + upEvent.clientX - startX, minSidebarWidth, maxSidebarWidth);
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      void updateUi({ sidebarWidth: nextWidth });
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp, { once: true });
  }

  function startViewportResize(event: ReactPointerEvent<HTMLButtonElement>): void {
    event.preventDefault();
    const pointerId = event.pointerId;
    const startX = event.clientX;
    const startY = event.clientY;
    const startWidth = activeViewport.width;
    const startHeight = activeViewport.height;
    const startScale = activeViewport.scale || 1;
    const containerId = activeContainer.id;
    event.currentTarget.setPointerCapture(pointerId);

    const getNextSize = (clientX: number, clientY: number): Pick<ViewportConfig, 'width' | 'height'> => ({
      width: Math.round(clamp(startWidth + (clientX - startX) / startScale, minViewportWidth, maxViewportWidth)),
      height: Math.round(clamp(startHeight + (clientY - startY) / startScale, minViewportHeight, maxViewportHeight))
    });

    const applyDraftSize = (nextSize: Pick<ViewportConfig, 'width' | 'height'>): void => {
      setWorkspace((current) => ({
        ...current,
        containers: current.containers.map((container) =>
          container.id === containerId
            ? {
                ...container,
                viewport: {
                  ...container.viewport,
                  presetId: 'custom',
                  fitToWindow: false,
                  width: nextSize.width,
                  height: nextSize.height
                }
              }
            : container
        )
      }));
    };

    const handlePointerMove = (moveEvent: PointerEvent): void => {
      applyDraftSize(getNextSize(moveEvent.clientX, moveEvent.clientY));
    };

    const cleanup = (): void => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerCancel);
    };

    const handlePointerUp = (upEvent: PointerEvent): void => {
      const nextSize = getNextSize(upEvent.clientX, upEvent.clientY);
      cleanup();
      applyDraftSize(nextSize);
      void updateActiveViewport({
        presetId: 'custom',
        fitToWindow: false,
        width: nextSize.width,
        height: nextSize.height
      });
    };

    const handlePointerCancel = (): void => {
      cleanup();
      void updateActiveViewport({
        presetId: activeViewport.presetId,
        fitToWindow: activeViewport.fitToWindow,
        width: startWidth,
        height: startHeight
      });
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp, { once: true });
    window.addEventListener('pointercancel', handlePointerCancel, { once: true });
  }

  return (
    <div className={hasOpenFloatingUi ? 'appShell hasFloatingUi' : 'appShell'}>
      <header className="titlebar">
        <div className="brand" style={{ width: sidebarCollapsed ? 56 : sidebarWidth }}>
          <div className="brandMark">
            <Box size={16} />
          </div>
          {!sidebarCollapsed && <span>Multi Browser</span>}
        </div>
        <div className="topTabs">
          {activeTabs.map((tab) => (
            <button
              key={tab.id}
              ref={tab.id === activeTab?.id ? selectedTabRef : undefined}
              title={tab.title}
              className={`topTab ${tab.id === activeTab?.id ? 'isActive' : ''}`}
              onClick={() => activateTab(tab.id)}
            >
              <span className="favicon">{tab.title === 'Google' ? 'G' : '▣'}</span>
              <span>{tab.title}</span>
              <span
                role="button"
                tabIndex={0}
                title="关闭标签页"
                className="tabCloseButton"
                onClick={(event) => {
                  event.stopPropagation();
                  void closeTab(tab.id);
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    event.stopPropagation();
                    void closeTab(tab.id);
                  }
                }}
              >
                <X size={13} />
              </span>
            </button>
          ))}
        </div>
        <button className="newTabButton" title="新建标签页" onClick={createActiveTab}>
          <Plus size={16} />
        </button>
        <WindowControls onClose={onClose} />
      </header>

      <main className="mainArea">
        <aside className="sidebar" style={{ flexBasis: sidebarWidth, width: sidebarWidth }}>
          <div className="searchBox">
            <Search size={15} />
            <input
              ref={sidebarSearchRef}
              onChange={(event) => setContainerSearch(event.currentTarget.value)}
              placeholder={isMac ? '搜索容器 (⌘F)' : '搜索容器 (Ctrl+F)'}
              value={containerSearch}
            />
          </div>
          <div className="groupList">
            {sidebarGroupViews.map(({ group, containers }) => (
              <ContainerGroupView
                key={group.id}
                group={group}
                groups={workspace.groups}
                containers={containers}
                keepAwake={workspace.ui.keepAwakeContainerIds}
                sleepMarkers={sleepMarkers}
                onCloseMenu={closeTransientFloatingUi}
                onContextMenu={(id) => { closeTransientFloatingUi(); setContainerMenuId(id); }}
                onToggleKeepAwake={(id) => {
                  setContainerMenuId(null);
                  const ids = workspace.ui.keepAwakeContainerIds;
                  void updateUi({ keepAwakeContainerIds: ids.includes(id) ? ids.filter(item => item !== id) : [...ids, id] });
                }}
                networkIssues={networkIssues}
                profilesById={profilesById}
                activeContainerId={activeContainer.id}
                tabCount={(containerId) => tabCounts.get(containerId) ?? 1}
                onActivate={activateContainer}
                onBeginRenameContainer={beginRenameContainer}
                onBeginRenameGroup={beginRenameGroup}
                onCreateContainer={openNewContainerDialog}
                onCommitRenameGroup={commitRenameGroup}
                onCommitRenameContainer={commitRenameContainer}
                editingGroupId={editingGroupId}
                editingGroupName={editingGroupName}
                onEditingGroupNameChange={setEditingGroupName}
                onCancelRenameGroup={() => setEditingGroupId(null)}
                groupMenuId={groupMenuId}
                editingContainerId={editingContainerId}
                editingContainerName={editingContainerName}
                onEditingContainerNameChange={setEditingContainerName}
                onCancelRenameContainer={() => setEditingContainerId(null)}
                onSetCollapsed={setGroupCollapsed}
                containerMenuId={containerMenuId}
                bookmarkAnchor={bookmarkAnchor}
                onBookmarkAnchor={setBookmarkAnchor}
                onToggleGroupMenu={toggleGroupMenu}
                onToggleContainerMenu={toggleContainerMenu}
                onRequestClearContainer={requestClearContainer}
                onRequestDeleteContainer={requestDeleteContainer}
                onRequestDeleteGroup={requestDeleteGroup}
                onMoveContainerToGroup={moveContainerToGroup}
                onReorderGroup={reorderGroup}
                onReorderContainer={reorderContainer}
                onShowNotes={openContainerNoteDialog}
                onShowPermissions={(container) => {
                  setContainerMenuId(null);
                  setPermissionDetailsContainerId(container.id);
                }}
                onShowNetwork={(container) => { setContainerMenuId(null); setNetworkContainer(container); }}
              />
            ))}
          </div>
          <div className="sidebarFooter">
            <button className="newGroupButton" onClick={openNewGroupDialog}>
              <Plus size={16} />
              新建分组
            </button>
          </div>
          <div
            aria-label="调整侧栏宽度"
            className="sidebarResizeHandle"
            onDoubleClick={() => updateUi({ sidebarWidth: defaultSidebarWidth })}
            onPointerDown={startSidebarResize}
            role="separator"
            title="拖动调整侧栏宽度，双击恢复默认"
          />
        </aside>

        <section className="browserPane">
          <nav className="navBar">
            <button title="后退" disabled={!activeTab?.navigation.canNavigateBack} onClick={() => window.multiBrowser?.navigateBackActiveTab()}>
              <ArrowLeft size={18} />
            </button>
            <button title="前进" disabled={!activeTab?.navigation.canNavigateForward} onClick={() => window.multiBrowser?.navigateForwardActiveTab()}>
              <ArrowRight size={18} />
            </button>
            <button
              aria-label={activeTab?.isLoading ? '停止加载' : '刷新'}
              title={activeTab?.isLoading ? '停止加载' : '刷新'}
              onClick={() => (activeTab?.isLoading ? window.multiBrowser?.stopActiveTab() : window.multiBrowser?.reloadActiveTab())}
            >
              {activeTab?.isLoading ? <X size={18} /> : <RefreshCw size={18} />}
            </button>
            <button title="首页" onClick={navigateHome}>
              <Home size={18} />
            </button>
            <form className="addressBar" data-floating-trigger="true" onSubmit={submitNavigation}>
              <Globe size={15} aria-hidden="true" />
              <input
                ref={addressInputRef}
                aria-label="地址栏"
                value={addressValue}
                aria-autocomplete="list"
                aria-controls={showAddressSuggestions ? 'address-history' : undefined}
                aria-activedescendant={showAddressSuggestions && selectedAddressSuggestionIndex !== null ? `address-option-${selectedAddressSuggestionIndex}` : undefined}
                onBlur={() => setAddressFocused(false)}
                onChange={(event) => {
                  setAddressValue(event.currentTarget.value);
                  setAddressFocused(true);
                }}
                onFocus={() => setAddressFocused(true)}
                onKeyDown={handleAddressKeyDown}
              />
              {showAddressSuggestions && (
                <div className="addressSuggestions" id="address-history" data-floating-root="true" role="listbox" aria-label="地址栏历史联想">
                  {addressSuggestions.map((entry, index) => (
                    <button
                      key={entry.id}
                      id={`address-option-${index}`}
                      tabIndex={-1}
                      type="button"
                      role="option"
                      aria-label={`打开历史记录 ${entry.title} ${entry.url}`}
                      aria-selected={index === selectedAddressSuggestionIndex}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => openAddressSuggestion(entry)}
                    >
                      <span>{entry.title}</span>
                      <em>{entry.url}</em>
                    </button>
                  ))}
                </div>
              )}
            </form>
            <div className="containerSwitcherControl">
              <button
                aria-expanded={containerSwitcherOpen}
                aria-haspopup="menu"
                className="containerPill"
                data-floating-trigger="true"
                onClick={toggleContainerSwitcher}
                title="切换容器"
              >
                <span style={{ background: activeContainer.color }} />
                {activeContainer.name}
                <ChevronDown size={14} />
              </button>
              {containerSwitcherOpen && (
                <ContainerSwitcherMenu
                  activeContainerId={activeContainer.id}
                  groups={containerSwitcherGroups}
                  tabCount={(containerId) => tabCounts.get(containerId) ?? 1}
                  onActivate={(containerId) => void activateContainer(containerId)}
                />
              )}
            </div>
            <button
              aria-expanded={bookmarkPanelOpen}
              data-floating-trigger="true"
              title="打开收藏夹"
              onClick={toggleBookmarkPanel}
            >
              <Star size={18} />
            </button>
            <button aria-expanded={downloadPanelOpen} data-floating-trigger="true" title="下载" onClick={toggleDownloadPanel}>
              <Download size={18} />
            </button>
            {pinnedToolbarExtensions.map((extension) => (
              <button
                key={extension.id}
                className="extensionActionButton"
                aria-label={`打开扩展 ${extension.name}`}
                title={extension.action?.defaultTitle ?? extension.name}
                onClick={() => void openExtensionPopup(extension)}
              >
                {extension.name.slice(0, 1).toUpperCase()}
              </button>
            ))}
            <button
              title="扩展程序"
              aria-expanded={extensionMenuOpen}
              data-floating-trigger="true"
              onClick={toggleExtensionMenu}
            >
              <Puzzle size={18} />
            </button>
            {update && <UpdateButton status={update} onOpen={() => setUpdateOpen(true)} />}
            <button title="更多" aria-expanded={moreMenuOpen} data-floating-trigger="true" onClick={toggleMoreMenu}>
              <MoreVertical size={18} />
            </button>
          </nav>

          {(bookmarkPanelOpen || (containerMenuId && bookmarkAnchor)) && bookmarkContainer && createPortal(
            <BookmarkPanel
              key={bookmarkContainer.id}
              anchor={bookmarkAnchor}
              container={bookmarkContainer}
              activeUrl={bookmarkTab?.url ?? ''}
              bookmarks={workspace.bookmarks}
              onCreate={(containerId) => bookmarkTab && void createBookmark({
                containerId,
                title: bookmarkTab.title,
                url: bookmarkTab.url,
                favicon: bookmarkTab.favicon ?? undefined
              })}
              onCreateManual={createBookmark}
              onDelete={deleteBookmarkItem}
              onOpen={openBookmark}
              onUpdate={updateBookmarkItem}
            />, document.body
          )}

          {downloadPanelOpen && (
            <DownloadPanel
              downloads={downloads}
              onCancel={cancelDownload}
              onOpen={openDownload}
              onShowInFolder={showDownloadInFolder}
            />
          )}

          {extensionMenuOpen && (
            <ExtensionMenu
              extensions={workspace.extensions}
              onManage={openExtensionsFromMenu}
              onOpenExtension={(extension) => {
                closeTransientFloatingUi();
                void openExtensionPopup(extension);
              }}
            />
          )}

          {moreMenuOpen && (
            <MoreMenu
              onCheckUpdates={() => {
                setMoreMenuOpen(false);
                setUpdateOpen(true);
                void window.multiBrowser.checkForUpdates();
              }}
              onOpenPassword={() => { setMoreMenuOpen(false); setPasswordOpen(true); }}
              onOpenSettings={() => { setMoreMenuOpen(false); setSettingsOpen(true); }}
              onGlobalRefresh={openGlobalRefreshFromMenu}
              onNewTab={createTabFromMenu}
              onOpenDevTools={toggleDevToolsFromMenu}
              onOpenNetwork={() => { setMoreMenuOpen(false); setNetworkContainer('library'); }}
              onOpenExtensions={openExtensionsFromMenu}
            />
          )}

          {internalPage === 'extensions' ? (
            <ExtensionManagerPage
              extensions={workspace.extensions}
              activeContainerId={activeContainer.id}
              containers={workspace.containers}
              search={extensionSearch}
              onBack={closeInternalPage}
              onInstall={installUnpackedExtension}
              onInstallZip={installZipExtension}
              onRemove={removeExtension}
              onSearch={setExtensionSearch}
              onSetEnabled={setExtensionEnabled}
              onSetPinned={setExtensionPinned}
              onSetScope={setExtensionScope}
              onShowDetails={(extension) => showExtensionDetails(extension.id)}
              onReloadAll={reloadExtensions}
            />
          ) : (
            <>
              <div className="viewportBar">
                <div className="presetControl">
                  <button
                    className="presetButton"
                    aria-expanded={viewportPresetMenuOpen}
                    aria-haspopup="menu"
                    data-floating-trigger="true"
                    onClick={toggleViewportPresetMenu}
                  >
                    <span>{formatPresetButton(activeViewport)}</span>
                    <ChevronDown size={14} />
                  </button>
                  {viewportPresetMenuOpen && (
                    <div className="presetMenu" data-floating-root="true" role="menu" aria-label="视口尺寸预设">
                      {viewportPresets.map((preset) => (
                        <button
                          key={preset.id}
                          className={preset.id === activeViewport.presetId ? 'isActive' : ''}
                          role="menuitem"
                          type="button"
                          onClick={() => applyViewportPreset(preset)}
                        >
                          <span>{preset.label}</span>
                          <em>{preset.width}x{preset.height}</em>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                <Choice label="视口缩放" value={String(activeViewport.scale)} onOpenChange={setViewportChoiceOpen}
                  options={Array.from(new Set([...viewportScaleSteps, activeViewport.scale])).sort((a, b) => a - b)
                    .map((scale) => ({ value: String(scale), label: formatScale(scale) }))}
                  onChange={(value) => void updateActiveViewport({ scale: Number(value) })} />
                <Choice label={viewportDisplayModeAriaLabel} value={viewportDisplayModeValue} onOpenChange={setViewportChoiceOpen}
                  options={[{ value: 'fit', label: '填满' }, { value: 'fixed', label: '固定' }]}
                  onChange={(value) => void changeViewportDisplayMode(value)} />
                <button
                  title="底部 DevTools"
                  aria-pressed={activeDevTools.open && activeDevTools.dock === 'bottom'}
                  onClick={() => openActiveDevTools('bottom')}
                >
                  <PanelBottom size={16} />
                </button>
                <button
                  title="右侧 DevTools"
                  aria-pressed={activeDevTools.open && activeDevTools.dock === 'right'}
                  onClick={() => openActiveDevTools('right')}
                >
                  <PanelRight size={16} />
                </button>
                {activeTab?.lastError && !activeTab.isLoading && (
                  <div className="loadError" role="status" title={activeTab.lastError}>
                    <AlertTriangle size={15} aria-hidden="true" />
                    <span>页面加载失败</span>
                    <button type="button" onClick={() => void window.multiBrowser.reloadActiveTab()}>重试</button>
                  </div>
                )}
              </div>

              <div className="contentStage" ref={contentStageRef}>
                <div
                  ref={viewportScrollAreaRef}
                  className={activeViewport.fitToWindow ? 'viewportScrollArea isFit' : 'viewportScrollArea'}
                  style={viewportScrollAreaStyle}
                >
                  <div
                    className={activeViewport.fitToWindow ? 'viewportFrame isFit' : 'viewportFrame'}
                    style={viewportFrameStyle}
                  >
                    <div
                      ref={webContentsHostRef}
                      className="webContentsHost"
                      data-testid="webcontents-host"
                      style={{ height: '100%' }}
                    />
                    <button
                      type="button"
                      aria-label="拖动调整视口尺寸"
                      className="viewportResizeHandle"
                      onPointerDown={startViewportResize}
                      title="拖动调整视口尺寸"
                    />
                  </div>
                </div>
              </div>

              <footer className="statusBar">
                <span>分组：{activeGroup?.name ?? '未分组'}</span>
                <span>容器：{activeContainer.name}</span>
                <button type="button" className="networkStatus" data-error={!!activeIssue} title="配置当前容器网络" onClick={() => setNetworkContainer(activeContainer)}>
                  {protocol && <ProtocolIcon protocol={protocol} />}
                  {activeIssue ? '代理异常 · 点击修复' : '网络'}：{networkLabel(connection)}
                  {activeContainer.networkProfileId && <b>{activeProfile?.name ?? '配置缺失'}</b>}
                </button>
                <ExitIp key={JSON.stringify([activeContainer.id, activeProfile?.id, connection])} id={activeContainer.id} />
                <span>
                  尺寸：{activeViewportPreset.label} ({activeViewport.width}x{activeViewport.height}) · {viewportDisplayModeLabel}
                </span>
                <span className="saved">配置已保存({formatSavedAt(workspace.ui.lastSavedAt)})</span>
                <button
                  className={`globalRefresh ${refreshState?.running ? 'isRunning' : ''}`}
                  onClick={openGlobalRefreshDialog}
                  title="刷新全部容器的全部 tab"
                >
                  <RefreshCw size={16} />
                </button>
              </footer>
            </>
          )}
        </section>
      </main>

      {refreshState && <div className="refreshToast">{formatRefreshState(refreshState)}</div>}
      {operationToast && <div className="operationToast" role="status">{operationToast}</div>}
      {confirmAction && (
        <DangerConfirmDialog
          action={confirmAction}
          onCancel={() => setConfirmAction(null)}
          onConfirm={confirmDangerousAction}
        />
      )}
      {createDialog && (
        <CreateWorkspaceDialog
          colorChoices={containerColorChoices}
          dialog={createDialog}
          groups={workspace.groups}
          newContainerColor={newContainerColor}
          newContainerName={newContainerName}
          newGroupName={newGroupName}
          onCancel={() => setCreateDialog(null)}
          onConfirmContainer={confirmCreateContainer}
          onConfirmGroup={confirmCreateGroup}
          onNewContainerColorChange={setNewContainerColor}
          onNewContainerNameChange={setNewContainerName}
          onNewGroupNameChange={setNewGroupName}
        />
      )}
      {refreshConfirmOpen && (
        <RefreshConfirmDialog
          isStarting={refreshStartPending}
          refreshState={refreshDialogStarted ? refreshState : null}
          tabCount={workspace.tabs.length}
          onCancel={closeGlobalRefreshDialog}
          onConfirm={runGlobalRefresh}
        />
      )}
      {extensionDetails && (
        <ExtensionDetailsDialog
          containers={workspace.containers}
          extension={extensionDetails}
          onClose={() => {
            setExtensionDetailsId(null);
            setExtensionDetails(null);
          }}
          onOpenDebugTarget={openExtensionDebugTarget}
          onSetScope={setExtensionScope}
        />
      )}
      {permissionDetailsContainer && (
        <PermissionDetailsDialog
          container={permissionDetailsContainer}
          onClose={() => setPermissionDetailsContainerId(null)}
        />
      )}
      {passwordOpen && <PasswordDialog onClose={() => setPasswordOpen(false)} />}
      {updateOpen && update && <UpdateDialog status={update} onClose={() => setUpdateOpen(false)} />}
      {settingsOpen && <GlobalSettings minutes={workspace.ui.deepSleepMinutes} onClose={() => setSettingsOpen(false)}
        onSave={(deepSleepMinutes) => updateUi({ deepSleepMinutes })} />}
      {networkContainer && <NetworkDialog workspace={workspace} container={networkContainer === 'library' ? undefined : networkContainer} onClose={() => setNetworkContainer(null)} />}
      {noteDialogContainer && (
        <ContainerNoteDialog
          container={noteDialogContainer}
          onCancel={() => setNoteDialogContainerId(null)}
          onSave={saveContainerNote}
        />
      )}
    </div>
  );
}

interface BookmarkPanelProps {
  anchor: HTMLButtonElement | null;
  container: Container;
  activeUrl: string;
  bookmarks: Bookmark[];
  onCreate: (containerId?: string) => void;
  onCreateManual: (input: { title: string; url: string; containerId?: string }) => Promise<boolean>;
  onDelete: (bookmark: Bookmark) => Promise<boolean>;
  onOpen: (bookmark: Bookmark) => void;
  onUpdate: (bookmark: Bookmark, input: { title: string; url: string }) => Promise<boolean>;
}

type BookmarkPanelMode = 'list' | 'create' | 'edit';

function BookmarkPanel(props: BookmarkPanelProps) {
  const panel = useRef<HTMLDivElement>(null);
  const [shared, setShared] = useState(false);
  const owner = shared ? undefined : props.container.id;
  const bookmarks = props.bookmarks.filter((item) => item.containerId === owner);
  useLayoutEffect(() => {
    const anchor = props.anchor;
    const element = panel.current;
    const menu = anchor?.parentElement;
    if (!anchor || !menu || !element) return;
    const position = () => {
      const row = anchor.getBoundingClientRect();
      const right = menu.getBoundingClientRect().right;
      element.style.left = `${Math.min(right + 4, window.innerWidth - element.offsetWidth - 8)}px`;
      element.style.top = `${Math.max(8, Math.min(row.top - 7, window.innerHeight - element.offsetHeight - 8))}px`;
    };
    position();
    const observer = new ResizeObserver(position);
    observer.observe(element);
    window.addEventListener('resize', position);
    document.addEventListener('scroll', position, true);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', position);
      document.removeEventListener('scroll', position, true);
    };
  }, [props.anchor]);
  const [query, setQuery] = useState('');
  const [mode, setMode] = useState<BookmarkPanelMode>('list');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState('');
  const [draftUrl, setDraftUrl] = useState('');
  const activeAlreadyBookmarked = Boolean(props.activeUrl) && bookmarks.some((bookmark) => bookmark.url === props.activeUrl);
  const editingBookmark = bookmarks.find((bookmark) => bookmark.id === editingId) ?? null;
  const normalizedQuery = query.trim().toLocaleLowerCase();
  const filteredBookmarks = bookmarks
    .sort((first, second) => second.updatedAt - first.updatedAt)
    .filter((bookmark) => {
      if (!normalizedQuery) {
        return true;
      }
      return `${bookmark.title} ${bookmark.url}`.toLocaleLowerCase().includes(normalizedQuery);
    });
  const submitLabel = mode === 'edit' ? '保存收藏' : '创建收藏';

  useEffect(() => {
    if (mode === 'edit' && editingId && !editingBookmark) {
      cancelDraft();
    }
  }, [editingBookmark, editingId, mode]);

  function startCreate(): void {
    setMode('create');
    setEditingId(null);
    setDraftTitle('');
    setDraftUrl('');
  }

  function startEdit(bookmark: Bookmark): void {
    setMode('edit');
    setEditingId(bookmark.id);
    setDraftTitle(bookmark.title);
    setDraftUrl(bookmark.url);
  }

  function cancelDraft(): void {
    setMode('list');
    setEditingId(null);
    setDraftTitle('');
    setDraftUrl('');
  }

  async function submitDraft(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const title = draftTitle.trim();
    const url = draftUrl.trim();
    if (!url) {
      return;
    }
    const saved =
      mode === 'edit' && editingBookmark
        ? await props.onUpdate(editingBookmark, { title, url })
        : await props.onCreateManual({ title, url, containerId: owner });
    if (saved) {
      setQuery('');
      cancelDraft();
    }
  }

  async function removeBookmark(bookmark: Bookmark): Promise<void> {
    const removed = await props.onDelete(bookmark);
    if (removed && bookmark.id === editingId) {
      cancelDraft();
    }
  }

  return (
    <div ref={panel} className={`bookmarkPanel${props.anchor ? ' sidebarBookmarks' : ''}`} data-floating-root="true" role="dialog" aria-label="收藏夹">
      <div className="bookmarkPanelHeader">
        <Star size={16} /><strong>{props.container.name} · 收藏夹</strong>
        <span>{bookmarks.length}</span>
      </div>
      <div className="bookmarkScope">
        {[false, true].map((value) => <button key={String(value)} type="button" aria-pressed={shared === value}
          onClick={() => { if (value !== shared) { cancelDraft(); setQuery(''); setShared(value); } }}>
          {value ? '全局' : '本容器'}
        </button>)}
      </div>
      <label className="bookmarkSearch">
        <Search size={15} />
        <input
          aria-label="搜索收藏"
          onChange={(event) => setQuery(event.currentTarget.value)}
          placeholder="搜索收藏"
          value={query}
        />
      </label>
      <div className="bookmarkActionRow">
        <button
          className="bookmarkPrimaryAction"
          disabled={!props.activeUrl || activeAlreadyBookmarked}
          onClick={() => { props.onCreate(owner); setQuery(''); }}
          type="button"
        >
          <Star size={15} />
          {activeAlreadyBookmarked ? '当前页面已收藏' : '收藏当前页面'}
        </button>
        <button className="bookmarkSecondaryAction" onClick={startCreate} type="button">
          <Plus size={15} />
          新增
        </button>
      </div>
      {mode !== 'list' && (
        <form noValidate className="bookmarkForm" onSubmit={(event) => void submitDraft(event)}>
          <div className="bookmarkFormHeader">
            <strong>{mode === 'edit' ? '编辑收藏' : '新增收藏'}</strong>
            <button aria-label={mode === 'edit' ? '取消编辑收藏' : '取消新增收藏'} onClick={cancelDraft} type="button">
              <X size={15} />
            </button>
          </div>
          <label>
            <span>标题</span>
            <input
              aria-label="收藏标题"
              autoFocus
              onChange={(event) => setDraftTitle(event.currentTarget.value)}
              placeholder="留空则自动使用网站标题"
              value={draftTitle}
            />
          </label>
          <label>
            <span>URL</span>
            <input
              aria-label="收藏 URL"
              onChange={(event) => setDraftUrl(event.currentTarget.value)}
              placeholder="https://example.com"
              required
              value={draftUrl}
            />
          </label>
          <div className="bookmarkFormActions">
            <button onClick={cancelDraft} type="button">
              取消
            </button>
            <button disabled={!draftUrl.trim()} type="submit">
              {submitLabel}
            </button>
          </div>
        </form>
      )}
      <div className="bookmarkList">
        {filteredBookmarks.length === 0 ? (
          <div className="bookmarkEmpty">{bookmarks.length === 0 ? '暂无收藏' : '未找到收藏'}</div>
        ) : (
          filteredBookmarks.map((bookmark) => (
            <div className="bookmarkItem" key={bookmark.id}>
              <button
                aria-label={`打开 ${bookmark.title}`}
                className="bookmarkItemMain"
                onClick={() => props.onOpen(bookmark)}
                title={bookmark.url}
                type="button"
              >
                <span>{bookmark.title}</span>
                <em>{bookmark.url}</em>
              </button>
              <div className="bookmarkItemActions">
                <button
                  aria-label={`编辑收藏 ${bookmark.title}`}
                  onClick={() => startEdit(bookmark)}
                  title="编辑收藏"
                  type="button"
                >
                  <Pencil size={14} />
                </button>
                <button
                  aria-label={`删除收藏 ${bookmark.title}`}
                  onClick={() => void removeBookmark(bookmark)}
                  title="删除收藏"
                  type="button"
                >
                  <Trash2 size={14} />
                </button>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

interface DownloadPanelProps {
  downloads: DownloadItemState[];
  onCancel: (download: DownloadItemState) => void;
  onOpen: (download: DownloadItemState) => void;
  onShowInFolder: (download: DownloadItemState) => void;
}

function DownloadPanel(props: DownloadPanelProps) {
  return (
    <div className="downloadPanel" data-floating-root="true" role="dialog" aria-label="下载内容">
      <div className="downloadPanelHeader">下载内容</div>
      <div className="downloadList">
        {props.downloads.length === 0 ? (
          <div className="downloadEmpty">暂无下载</div>
        ) : (
          props.downloads.map((download) => (
            <div className="downloadItem" key={download.id}>
              <div className="downloadIcon">
                <Download size={17} />
              </div>
              <div className="downloadMeta">
                <strong title={download.filename}>{download.filename}</strong>
                <span>
                  {formatDownloadSize(download)} · {formatDownloadState(download.state)}
                </span>
                <div className="downloadActions">
                  <button
                    disabled={download.state !== 'completed'}
                    onClick={() => props.onOpen(download)}
                    type="button"
                    aria-label={`打开 ${download.filename}`}
                  >
                    打开
                  </button>
                  <button
                    onClick={() => props.onShowInFolder(download)}
                    type="button"
                    aria-label={`在文件夹中显示 ${download.filename}`}
                  >
                    在文件夹中显示
                  </button>
                  {download.state === 'progressing' && (
                    <button onClick={() => props.onCancel(download)} type="button" aria-label={`取消 ${download.filename}`}>
                      取消
                    </button>
                  )}
                </div>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

interface MoreMenuProps {
  onCheckUpdates: () => void;
  onOpenPassword: () => void;
  onOpenSettings: () => void;
  onGlobalRefresh: () => void;
  onNewTab: () => void;
  onOpenDevTools: () => void;
  onOpenNetwork: () => void;
  onOpenExtensions: () => void;
}

interface ExtensionManagerPageProps {
  extensions: ExtensionInstall[];
  activeContainerId: string;
  containers: Container[];
  search: string;
  onBack: () => void;
  onInstall: () => void;
  onInstallZip: () => void;
  onReloadAll: () => void;
  onRemove: (extension: ExtensionInstall) => void;
  onSearch: (value: string) => void;
  onSetEnabled: (extension: ExtensionInstall, enabled: boolean) => void;
  onSetPinned: (extension: ExtensionInstall, pinned: boolean) => void;
  onSetScope: (extension: ExtensionInstall, scope: ExtensionInstallScope) => void;
  onShowDetails: (extension: ExtensionInstall) => void;
}

function ExtensionManagerPage(props: ExtensionManagerPageProps) {
  const query = props.search.trim().toLocaleLowerCase();
  const filteredExtensions = query
    ? props.extensions.filter((extension) => extension.name.toLocaleLowerCase().includes(query))
    : props.extensions;

  return (
    <section className="extensionPage" role="region" aria-label="扩展程序">
      <div className="extensionTopbar">
        <div className="extensionTitle">
          <Puzzle size={24} />
          <h1>扩展程序</h1>
        </div>
        <label className="extensionSearch">
          <Search size={18} />
          <input
            aria-label="搜索扩展程序"
            placeholder="搜索扩展程序"
            value={props.search}
            onChange={(event) => props.onSearch(event.currentTarget.value)}
          />
        </label>
        <button className="extensionBackButton" type="button" onClick={props.onBack}>
          返回浏览器
        </button>
      </div>

      <div className="extensionContent">
        <aside className="extensionSideNav">
          <div className="isActive">
            <Puzzle size={18} />
            我的扩展程序
          </div>
          <div>键盘快捷键</div>
          <p>由公司内部管理</p>
        </aside>

        <div className="extensionMain">
          <div className="extensionActions">
            <button type="button" onClick={props.onInstall}>
              加载未打包的扩展程序
            </button>
            <button type="button" onClick={props.onInstallZip}>
              导入 zip 扩展
            </button>
            <button type="button" onClick={props.onReloadAll}>
              更新
            </button>
          </div>
          <h2>所有扩展程序</h2>
          {filteredExtensions.length === 0 ? (
            <div className="extensionEmpty">{props.extensions.length === 0 ? '暂无扩展' : '未找到扩展'}</div>
          ) : (
            <div className="extensionGrid">
              {filteredExtensions.map((extension) => (
                <article className="extensionCard" key={extension.id}>
                  <div className="extensionIcon">{extension.name.slice(0, 1).toUpperCase()}</div>
                  <div className="extensionCardBody">
                    <header>
                      <strong>{extension.name}</strong>
                      <span>{extension.version}</span>
                    </header>
                    <p>{extension.description || '内部扩展，权限默认授予，运行态按容器 session 隔离。'}</p>
                    <dl>
                      <div>
                        <dt>ID</dt>
                        <dd>{extension.runtimeExtensionId ?? extension.id}</dd>
                      </div>
                      <div>
                        <dt>权限</dt>
                        <dd>{formatExtensionPermissions(extension)}</dd>
                      </div>
                      <div>
                        <dt>范围</dt>
                        <dd>{formatExtensionScope(extension, props.containers)}</dd>
                      </div>
                      <div>
                        <dt>当前容器</dt>
                        <dd>{isExtensionAvailableForContainer(extension, props.activeContainerId) ? '可用' : '未启用'}</dd>
                      </div>
                    </dl>
                    <div className="extensionCardActions">
                      <button
                        type="button"
                        aria-label={`详情 ${extension.name}`}
                        onClick={() => props.onShowDetails(extension)}
                      >
                        详情
                      </button>
                      <button type="button" aria-label={`移除 ${extension.name}`} onClick={() => props.onRemove(extension)}>
                        移除
                      </button>
                      <button
                        type="button"
                        onClick={() => props.onSetPinned(extension, !extension.pinned)}
                        aria-label={extension.pinned ? `取消固定 ${extension.name}` : `固定 ${extension.name}`}
                        aria-pressed={extension.pinned}
                      >
                        {extension.pinned ? '取消固定' : '固定'}
                      </button>
                      <button
                        type="button"
                        aria-label={`限制 ${extension.name} 到当前容器`}
                        onClick={() =>
                          props.onSetScope(extension, { type: 'selected-containers', containerIds: [props.activeContainerId] })
                        }
                      >
                        仅当前容器
                      </button>
                    </div>
                  </div>
                  <button
                    className="extensionToggle"
                    type="button"
                    aria-label={extension.enabled ? `停用 ${extension.name}` : `启用 ${extension.name}`}
                    aria-pressed={extension.enabled}
                    onClick={() => props.onSetEnabled(extension, !extension.enabled)}
                  />
                </article>
              ))}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

interface ExtensionDetailsDialogProps {
  containers: Container[];
  extension: ExtensionDetails;
  onClose: () => void;
  onOpenDebugTarget: (extension: ExtensionInstall, target: ExtensionDebugTargetType) => void;
  onSetScope: (extension: ExtensionInstall, scope: ExtensionInstallScope) => void;
}

function ExtensionDetailsDialog(props: ExtensionDetailsDialogProps) {
  const extension = props.extension;

  return (
    <div className="dialogScrim" onMouseDown={props.onClose}>
      <section
        aria-label="扩展详情"
        aria-modal="true"
        className="extensionDetailsDialog"
        onMouseDown={(event) => event.stopPropagation()}
        role="dialog"
      >
        <header>
          <div className="extensionDetailsIcon">{extension.name.slice(0, 1).toUpperCase()}</div>
          <div>
            <h2>{extension.name}</h2>
            <p>{extension.description || '内部扩展，运行态按容器 session 隔离。'}</p>
          </div>
        </header>
        <dl className="extensionDetailsList">
          <div>
            <dt>ID</dt>
            <dd>{extension.runtimeExtensionId ?? extension.id}</dd>
          </div>
          <div>
            <dt>版本</dt>
            <dd>{extension.version}</dd>
          </div>
          <div>
            <dt>Manifest</dt>
            <dd>{formatManifestVersion(extension.manifestVersion)}</dd>
          </div>
          <div>
            <dt>来源</dt>
            <dd>{extension.sourceType}</dd>
          </div>
          <div>
            <dt>Action popup</dt>
            <dd>{extension.action?.defaultPopup ?? '无'}</dd>
          </div>
          <div>
            <dt>权限</dt>
            <dd>{formatListValue(extension.grantedPermissions)}</dd>
          </div>
          <div>
            <dt>Host 权限</dt>
            <dd>{formatListValue(extension.grantedHostPermissions)}</dd>
          </div>
          <div>
            <dt>启用范围</dt>
            <dd>{formatExtensionScope(extension, props.containers)}</dd>
          </div>
          <div>
            <dt>状态</dt>
            <dd>{extension.enabled ? '已启用' : '已停用'} / {extension.pinned ? '已固定' : '未固定'}</dd>
          </div>
          <div>
            <dt>兼容状态</dt>
            <dd>{extension.compatibility}</dd>
          </div>
          <div>
            <dt>调试目标</dt>
            <dd>{formatDebugTargets(extension.debugTargets)}</dd>
          </div>
          {extension.compatibilityRecord && (
            <div>
              <dt>兼容记录</dt>
              <dd>{formatCompatibilityRecord(extension.compatibilityRecord)}</dd>
            </div>
          )}
          <div>
            <dt>托管路径</dt>
            <dd>{extension.managedPath}</dd>
          </div>
        </dl>
        <section className="extensionScopeSection" aria-label="扩展启用范围">
          <h3>启用范围</h3>
          <div className="extensionScopeActions">
            <button
              type="button"
              aria-pressed={extension.installScope.type === 'all-containers'}
              onClick={() => props.onSetScope(extension, { type: 'all-containers' })}
            >
              全部容器
            </button>
            {props.containers.map((container) => (
              <button
                key={container.id}
                type="button"
                aria-pressed={
                  extension.installScope.type === 'selected-containers' &&
                  extension.installScope.containerIds.length === 1 &&
                  extension.installScope.containerIds[0] === container.id
                }
                onClick={() => props.onSetScope(extension, { type: 'selected-containers', containerIds: [container.id] })}
              >
                仅 {container.name}
              </button>
            ))}
          </div>
        </section>
        <section className="extensionDebugSection" aria-label="扩展调试目标">
          <h3>调试</h3>
          <div className="extensionDebugActions">
            {extension.debugTargets.map((target) => (
              <button
                key={target.type}
                type="button"
                disabled={!target.available}
                aria-label={`调试 ${target.title}`}
                onClick={() => props.onOpenDebugTarget(extension, target.type)}
              >
                {target.title}
              </button>
            ))}
          </div>
        </section>
        <div className="dialogActions">
          <button className="primaryAction" type="button" onClick={props.onClose}>
            关闭
          </button>
        </div>
      </section>
    </div>
  );
}

interface PermissionDetailsDialogProps {
  container: Container;
  onClose: () => void;
}

function PermissionDetailsDialog(props: PermissionDetailsDialogProps) {
  const sitePermissionEntries = Object.entries(props.container.permissions.sitePermissions);

  return (
    <div className="dialogScrim" onMouseDown={props.onClose}>
      <section
        aria-label="权限记录"
        aria-modal="true"
        className="extensionDetailsDialog"
        onMouseDown={(event) => event.stopPropagation()}
        role="dialog"
      >
        <header>
          <div className="extensionDetailsIcon">
            <Lock size={22} />
          </div>
          <div>
            <h2>权限记录</h2>
            <p>{props.container.name} · 默认允许，按容器记录</p>
          </div>
        </header>
        <dl className="extensionDetailsList">
          <div>
            <dt>默认策略</dt>
            <dd>{props.container.permissions.defaultPolicy === 'allow' ? '允许' : props.container.permissions.defaultPolicy}</dd>
          </div>
          {sitePermissionEntries.length === 0 ? (
            <div>
              <dt>站点权限</dt>
              <dd>暂无记录</dd>
            </div>
          ) : (
            sitePermissionEntries.map(([origin, permissions]) => (
              <div key={origin}>
                <dt>{origin}</dt>
                <dd>{formatSitePermissionRecord(permissions)}</dd>
              </div>
            ))
          )}
        </dl>
        <div className="dialogActions">
          <button className="primaryAction" type="button" onClick={props.onClose}>
            关闭
          </button>
        </div>
      </section>
    </div>
  );
}

interface ExtensionMenuProps {
  extensions: ExtensionInstall[];
  onManage: () => void;
  onOpenExtension: (extension: ExtensionInstall) => void;
}

function ExtensionMenu(props: ExtensionMenuProps) {
  const enabledExtensions = props.extensions.filter((extension) => extension.enabled);

  return (
    <div className="extensionMenu" data-floating-root="true" role="menu" aria-label="扩展程序菜单">
      <div className="extensionMenuHeader">
        <strong>扩展程序</strong>
        <span>{props.extensions.length}</span>
      </div>
      {enabledExtensions.length > 0 ? (
        <div className="extensionMenuList">
          {enabledExtensions.map((extension) => (
            <button key={extension.id} role="menuitem" type="button" onClick={() => props.onOpenExtension(extension)}>
              <span className="extensionMenuIcon">{extension.name.slice(0, 1).toUpperCase()}</span>
              <span title={extension.name}>{extension.action?.defaultTitle ?? extension.name}</span>
            </button>
          ))}
        </div>
      ) : (
        <div className="extensionMenuEmpty">暂无启用扩展</div>
      )}
      <div className="extensionMenuSeparator" />
      <button role="menuitem" type="button" onClick={props.onManage}>
        <Puzzle size={16} />
        <span>管理扩展程序</span>
      </button>
    </div>
  );
}

function GlobalSettings({ minutes, onClose, onSave }: {
  minutes: number; onClose: () => void; onSave: (minutes: number) => Promise<void>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [value, setValue] = useState(String(minutes));
  const [error, setError] = useState(false);
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  return <dialog ref={dialog} className="networkDialog" aria-labelledby="settings-title" onCancel={onClose}>
    <header><Settings size={20} /><h2 id="settings-title">全局设置</h2></header>
    <fieldset>
      <label>后台容器深度休眠
        <Choice label="后台容器深度休眠" value={value} onChange={setValue}
          options={sleepMinutes.map(n => ({ value: String(n), label: n ? '闲置 ' + n + ' 分钟后' : '从不休眠' }))} />
      </label>
      <p>休眠会释放网页内存，保留登录数据和缓存。切回时自动重新加载当前标签，其他标签在点开时恢复。</p>
      <p>检测到任务时自动跳过。运行重要任务或有未保存内容时，请在容器菜单中开启「保持运行」。</p>
    </fieldset>
    {error && <p role="alert" className="networkError">设置保存失败，请重试。</p>}
    <div className="dialogActions">
      <button type="button" onClick={onClose}>取消</button>
      <button type="button" className="primaryAction" onClick={() => void onSave(Number(value)).then(onClose, () => setError(true))}>保存设置</button>
    </div>
  </dialog>;
}

function MoreMenu(props: MoreMenuProps) {
  return (
    <div className="moreMenu" data-floating-root="true" role="menu" aria-label="更多菜单">
      <button role="menuitem" type="button" onClick={props.onNewTab}>
        <Plus size={16} />
        <span>新建标签页</span>
        <em>{isMac ? '⌘T' : 'Ctrl+T'}</em>
      </button>
      <button role="menuitem" type="button" onClick={props.onOpenNetwork}>
        <Cable size={16} /> 网络配置库
      </button>
      <button role="menuitem" type="button" onClick={props.onOpenExtensions}>
        <Puzzle size={16} />
        <span>扩展程序</span>
        <em>mb://extensions</em>
      </button>
      <button role="menuitem" type="button" onClick={props.onOpenDevTools}>
        <PanelRight size={16} />
        <span>开发者工具</span>
        <em>F12</em>
      </button>
      <div className="moreMenuSeparator" />
      <button role="menuitem" type="button" onClick={props.onOpenSettings}>
        <Settings size={16} /> 全局设置
      </button>
      <button role="menuitem" type="button" onClick={props.onOpenPassword}>
        <Lock size={16} /> 启动密码
      </button>
      <button role="menuitem" type="button" onClick={props.onCheckUpdates}>
        <Download size={16} /> 检查更新
      </button>
      <button role="menuitem" type="button" onClick={props.onGlobalRefresh}>
        <RefreshCw size={16} />
        <span>全局刷新全部标签</span>
      </button>
    </div>
  );
}

function formatRefreshState(state: GlobalRefreshState): string {
  const processed = state.refreshedTabs + state.failedTabs.length;
  if (state.running) {
    return `正在刷新全部容器 tab · ${processed}/${state.totalTabs}`;
  }
  if (state.failedTabs.length > 0) {
    return `已刷新 ${state.refreshedTabs}/${state.totalTabs} · 失败 ${state.failedTabs.length}`;
  }
  return `已刷新 ${state.refreshedTabs}/${state.totalTabs}`;
}

function getViewportPreset(viewport: ViewportConfig): ViewportPreset {
  return getViewportPresetOrCustom(viewport);
}

function formatPresetButton(viewport: ViewportConfig): string {
  const preset = getViewportPreset(viewport);
  return `${preset.label} · ${viewport.width}x${viewport.height}`;
}

function formatScale(scale: number): string {
  return `${Math.round(scale * 100)}%`;
}

function formatSavedAt(timestamp: number): string {
  const date = new Date(timestamp);
  const pad = (value: number): string => String(value).padStart(2, '0');
  return [
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`,
    `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
  ].join(' ');
}

function formatDownloadState(state: DownloadItemState['state']): string {
  switch (state) {
    case 'completed':
      return '已完成';
    case 'cancelled':
      return '已取消';
    case 'interrupted':
      return '已中断';
    case 'progressing':
      return '下载中';
  }
}

function formatExtensionPermissions(extension: ExtensionInstall): string {
  const permissions = [...extension.grantedPermissions, ...extension.grantedHostPermissions];
  return permissions.length > 0 ? permissions.join(', ') : '无额外权限';
}

function formatManifestVersion(version: number | undefined): string {
  return typeof version === 'number' ? `Manifest V${version}` : '未知';
}

function formatListValue(values: string[]): string {
  return values.length > 0 ? values.join(', ') : '无';
}

function formatSitePermissionRecord(permissions: Record<string, 'allow'>): string {
  const entries = Object.entries(permissions).map(([permission, status]) => `${permission}: ${status}`);
  return entries.length > 0 ? entries.join(', ') : '无';
}

function formatExtensionScope(extension: ExtensionInstall, containers: Container[]): string {
  if (extension.installScope.type === 'all-containers') {
    return '全部容器';
  }
  const names = extension.installScope.containerIds.map(
    (containerId) => containers.find((container) => container.id === containerId)?.name ?? containerId
  );
  return names.length > 0 ? names.join(', ') : '未启用到容器';
}

function formatDebugTargets(targets: ExtensionDebugTarget[]): string {
  return targets.map((target) => `${target.title}: ${target.available ? '可用' : '不可用'}`).join(', ');
}

function formatCompatibilityRecord(record: ExtensionCompatibilityRecord): string {
  const failed = record.failedScenarios
    .map((item) => `${item.scenario}: ${item.missingApi ? `${item.missingApi} · ` : ''}${item.impact}`)
    .join('; ');
  const passed = record.passedScenarios.join(', ') || '无';
  return `结果 ${record.result}; 已通过 ${passed}; 未通过 ${failed || '无'}`;
}

function isExtensionAvailableForContainer(extension: ExtensionInstall, containerId: string): boolean {
  return (
    extension.enabled &&
    (extension.installScope.type === 'all-containers' || extension.installScope.containerIds.includes(containerId))
  );
}

function formatDownloadSize(download: DownloadItemState): string {
  const bytes = download.totalBytes > 0 ? download.totalBytes : download.receivedBytes;
  if (bytes <= 0) {
    return '未知大小';
  }
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${Math.round(bytes / 102.4) / 10} KB`;
  }
  return `${Math.round(bytes / 1024 / 102.4) / 10} MB`;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(value)));
}

function getNativeContentBounds(host: HTMLElement): NativeContentBounds {
  const hostRect = host.getBoundingClientRect();
  const roundedHost = {
    x: Math.round(hostRect.x),
    y: Math.round(hostRect.y),
    width: Math.max(1, Math.round(hostRect.width)),
    height: Math.max(1, Math.round(hostRect.height))
  };

  return {
    x: roundedHost.x,
    y: roundedHost.y,
    width: roundedHost.width,
    height: roundedHost.height
  };
}

function isTransientFloatingUiTarget(target: EventTarget | null): boolean {
  return target instanceof Element && Boolean(target.closest(`${transientFloatingRootSelector}, ${transientFloatingTriggerSelector}`));
}

function isTransientFloatingTriggerTarget(target: EventTarget | null): boolean {
  return target instanceof Element && Boolean(target.closest(transientFloatingTriggerSelector));
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function positionSidebarMenu(menu: HTMLDivElement | null) {
  const row = menu?.parentElement;
  const list = row?.closest('.groupList');
  if (!menu || !row || !list) return;

  const position = () => {
    const bounds = list.getBoundingClientRect();
    const anchor = row.getBoundingClientRect();
    const above = anchor.top - bounds.top - 8;
    const below = bounds.bottom - anchor.bottom - 8;
    const openAbove = menu.scrollHeight + 2 > below && above > below;
    menu.classList.toggle('opensAbove', openAbove);
    menu.style.maxHeight = `${Math.max(0, openAbove ? above : below)}px`;
  };

  position();
  const observer = new ResizeObserver(position);
  observer.observe(list);
  list.addEventListener('scroll', position);
  return () => {
    observer.disconnect();
    list.removeEventListener('scroll', position);
  };
}

type ContainerDrop = { id: string; after: boolean };
type ContainerDestination = 'up' | 'down' | ContainerDrop;

interface ContainerGroupViewProps {
  sleepMarkers: Record<string, SleepMarker>;
  onCloseMenu: () => void;
  onContextMenu: (id: string) => void;
  keepAwake: string[];
  onToggleKeepAwake: (id: string) => void;
  bookmarkAnchor: HTMLButtonElement | null;
  onBookmarkAnchor: (button: HTMLButtonElement | null) => void;
  networkIssues: Record<string, string>;
  profilesById: ReadonlyMap<string, SavedNetwork>;
  group: ContainerGroup;
  groups: ContainerGroup[];
  containers: Container[];
  activeContainerId: string;
  editingGroupId: string | null;
  editingGroupName: string;
  editingContainerId: string | null;
  editingContainerName: string;
  tabCount: (containerId: string) => number;
  onActivate: (containerId: string) => void;
  onBeginRenameGroup: (group: ContainerGroup) => void;
  onBeginRenameContainer: (container: Container) => void;
  onCreateContainer: (groupId: string) => void;
  onCommitRenameGroup: (group: ContainerGroup, name?: string) => void;
  onCommitRenameContainer: (container: Container, name?: string) => void;
  onEditingGroupNameChange: (name: string) => void;
  onCancelRenameGroup: () => void;
  groupMenuId: string | null;
  onEditingContainerNameChange: (name: string) => void;
  onCancelRenameContainer: () => void;
  onSetCollapsed: (groupId: string, collapsed: boolean) => void;
  containerMenuId: string | null;
  onToggleGroupMenu: (groupId: string) => void;
  onToggleContainerMenu: (containerId: string) => void;
  onRequestClearContainer: (container: Container) => void;
  onRequestDeleteContainer: (container: Container) => void;
  onRequestDeleteGroup: (group: ContainerGroup) => void;
  onMoveContainerToGroup: (container: Container, groupId: string) => void;
  onReorderGroup: (group: ContainerGroup, direction: 'up' | 'down') => void;
  onReorderContainer: (container: Container, direction: ContainerDestination) => void;
  onShowNotes: (container: Container) => void;
  onShowPermissions: (container: Container) => void;
  onShowNetwork: (container: Container) => void;
}

interface ContainerSwitcherMenuProps {
  activeContainerId: string;
  groups: Array<{ group: ContainerGroup; containers: Container[] }>;
  tabCount: (containerId: string) => number;
  onActivate: (containerId: string) => void;
}

function ContainerSwitcherMenu(props: ContainerSwitcherMenuProps) {
  return (
    <div className="containerSwitcherMenu" data-floating-root="true" role="menu" aria-label="切换容器">
      {props.groups.map(({ group, containers }) => (
        <section className="switcherGroup" key={group.id} aria-label={group.name}>
          <div className="switcherGroupHeader">
            <strong>{group.name}</strong>
            <span>{containers.length}</span>
          </div>
          {containers.map((container) => (
            <button
              aria-checked={container.id === props.activeContainerId}
              key={container.id}
              onClick={() => props.onActivate(container.id)}
              role="menuitemradio"
              type="button"
            >
              <span className="switcherColor" style={{ background: container.color }} />
              <span className="switcherName">{container.name}</span>
              <em>{props.tabCount(container.id)}</em>
            </button>
          ))}
        </section>
      ))}
    </div>
  );
}

function ExitIp({ id }: { id: string }) {
  const [result, setResult] = useState<string>();
  const [loading, setLoading] = useState(true);
  async function refresh(manual: boolean) {
    setLoading(true);
    const ip = await window.multiBrowser.networkExitIp(id, manual).catch(() => '获取失败');
    setResult(ip);
    setLoading(false);
  }
  useEffect(() => {
    void refresh(false);
  }, [id]);
  return <button className="exitIp" type="button" disabled={loading} aria-live="polite"
    aria-label="检测出口 IP" onClick={() => void refresh(true)}>
    <RefreshCw size={13} aria-hidden="true" />
    {loading ? '出口 IP 检测中…' : result ? `出口 IP ${result}` : '检测出口 IP'}
  </button>;
}

function ProtocolIcon({ protocol }: { protocol: 'http' | 'https' | 'socks5' | 'ssh' }) {
  const Icon = { http: Globe, https: ShieldCheck, socks5: Network, ssh: Route }[protocol];
  return <Icon className={`networkIcon ${protocol}`} size={16} strokeWidth={2.2} aria-hidden="true" />;
}

function ContainerNetworkIcon({ container, profilesById, issue, onRepair }: {
  container: Container;
  profilesById: ReadonlyMap<string, SavedNetwork>;
  issue?: string;
  onRepair: () => void;
}) {
  const [visible, setVisible] = useState(false);
  const tooltip = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const card = tooltip.current;
    const anchor = card?.parentElement;
    const list = anchor?.closest('.groupList');
    if (!card || !anchor || !list) return;
    const bounds = list.getBoundingClientRect();
    const icon = anchor.getBoundingClientRect();
    card.style.left = `${bounds.left + 10}px`;
    card.style.width = `${Math.min(bounds.width - 22, 280)}px`;
    const height = card.offsetHeight;
    const below = icon.bottom + 8;
    card.style.top = `${below + height <= bounds.bottom ? below : Math.max(bounds.top, icon.top - height - 8)}px`;
    const dismiss = () => setVisible(false);
    list.addEventListener('scroll', dismiss);
    window.addEventListener('resize', dismiss);
    return () => {
      list.removeEventListener('scroll', dismiss);
      window.removeEventListener('resize', dismiss);
    };
  }, [visible, issue]);
  const saved = container.networkProfileId ? profilesById.get(container.networkProfileId) : undefined;
  const profile = container.networkProfileId ? saved?.profile : container.network;
  if (profile?.mode !== 'proxy' && profile?.mode !== 'ssh') {
    return issue ? <button className="networkIcon broken" type="button" title={issue} aria-label="修复网络配置"
      onClick={(event) => { event.stopPropagation(); onRepair(); }}><AlertTriangle size={16} /></button> : null;
  }
  const protocol = profile.mode === 'ssh' ? 'ssh' : profile.protocol;
  const label = saved ? `${saved.name} · ${networkLabel(profile)}` : networkLabel(profile);
  const auth = profile.mode === 'ssh'
    ? { password: '密码', agent: 'SSH Agent', key: profile.keyId ? '密钥库私钥' : '缺少私钥' }[profile.auth]
    : profile.username ? '用户名和密码' : '无需认证';
  return (
    <button type="button" className={`networkIcon ${protocol}${issue ? ' broken' : ''}`}
      aria-label={issue ? `修复网络配置 · ${issue}` : label}
      onKeyDown={(event) => event.stopPropagation()}
      onClick={(event) => { event.stopPropagation(); onRepair(); }}
      onMouseEnter={() => setVisible(true)} onMouseLeave={() => setVisible(false)} onMouseDown={() => setVisible(false)}>
      {issue ? <AlertTriangle size={16} /> : <Route size={17} strokeWidth={2.2} />}
      {visible && <span className="networkTooltip" role="tooltip" ref={tooltip}>
        <strong><Route size={16} />{saved?.name || '独立配置'}</strong>
        {issue && <em role="alert">{issue}。点击图标修复</em>}
        <small>协议</small><b>{networkLabel(profile)}</b>
        <small>服务器</small><b>{profile.host}</b>
        <small>端口</small><b>{profile.port}</b>
        {profile.username && <><small>用户名</small><b>{profile.username}</b></>}
        <small>认证</small><b>{auth}</b>
      </span>}
    </button>
  );
}

function ContainerGroupView(props: ContainerGroupViewProps) {
  const [hovered, setHovered] = useState<string | null>(null);
  const dismiss = useCallback(() => setHovered(null), []);
  const [dragged, setDragged] = useState<Container | null>(null);
  const [drop, setDrop] = useState<ContainerDrop | null>(null);
  const interactive = useRef(false);
  function endDrag() {
    setDragged(null);
    setDrop(null);
  }

  const orderedGroupIds = [...props.groups].sort((first, second) => first.order - second.order).map((group) => group.id);
  const groupIndex = orderedGroupIds.indexOf(props.group.id);
  const isFirstGroup = groupIndex <= 0;
  const isLastGroup = groupIndex < 0 || groupIndex >= orderedGroupIds.length - 1;

  return (
    <section className="containerGroup">
      <div className="groupHeader">
        <button
          aria-expanded={!props.group.collapsed}
          className={props.group.collapsed ? 'groupToggle isCollapsed' : 'groupToggle'}
          onClick={() => props.onSetCollapsed(props.group.id, !props.group.collapsed)}
          title={`${props.group.collapsed ? '展开' : '折叠'}分组 ${props.group.name}`}
        >
          <ChevronDown size={14} />
        </button>
        {props.editingGroupId === props.group.id ? (
          <input
            aria-label="分组名称"
            autoFocus
            className="groupNameInput"
            onBlur={() => props.onCommitRenameGroup(props.group)}
            onChange={(event) => props.onEditingGroupNameChange(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                props.onCommitRenameGroup(props.group);
              }
              if (event.key === 'Escape') {
                event.preventDefault();
                props.onCancelRenameGroup();
              }
            }}
            value={props.editingGroupName}
          />
        ) : (
          <strong>{props.group.name}</strong>
        )}
        <span>{props.containers.length}</span>
        <button title={`重命名分组 ${props.group.name}`} onClick={() => props.onBeginRenameGroup(props.group)}>
          <Pencil size={14} />
        </button>
        <button title="在此分组新建容器" onClick={() => props.onCreateContainer(props.group.id)}>
          <Plus size={15} />
        </button>
        <button
          aria-expanded={props.groupMenuId === props.group.id}
          aria-haspopup="menu"
          data-floating-trigger="true"
          title={`分组操作 ${props.group.name}`}
          onClick={() => props.onToggleGroupMenu(props.group.id)}
        >
          <MoreVertical size={15} />
        </button>
        {props.groupMenuId === props.group.id && (
          <div
            ref={positionSidebarMenu}
            className="containerActionMenu groupActionMenu"
            data-floating-root="true"
            role="menu"
            onClick={(event) => event.stopPropagation()}
          >
            <button
              disabled={isFirstGroup}
              role="menuitem"
              type="button"
              onClick={() => props.onReorderGroup(props.group, 'up')}
            >
              <ArrowUp size={14} />
              上移分组
            </button>
            <button
              disabled={isLastGroup}
              role="menuitem"
              type="button"
              onClick={() => props.onReorderGroup(props.group, 'down')}
            >
              <ArrowDown size={14} />
              下移分组
            </button>
            <div className="containerActionMenuDivider" role="separator" />
            <button className="danger" role="menuitem" type="button" onClick={() => props.onRequestDeleteGroup(props.group)}>
              <Trash2 size={14} />
              删除分组
            </button>
          </div>
        )}
      </div>
      {!props.group.collapsed &&
        props.containers.map((container) => (
          <div
            key={container.id}
            className={container.id === props.activeContainerId ? 'containerRow isActive' : 'containerRow'}
            draggable={props.containers.length > 1 && props.editingContainerId !== container.id}
            data-dragging={dragged?.id === container.id || undefined}
            data-drop={drop?.id === container.id ? drop.after ? 'after' : 'before' : undefined}
            onMouseOver={event => setHovered((event.target as Element).closest('button, input, [role="menu"]') ? null : container.id)}
            onMouseLeave={dismiss}
            onFocus={event => { if (event.target === event.currentTarget && event.target.matches(':focus-visible')) setHovered(container.id); }}
            onBlur={dismiss}
            onContextMenu={event => {
              if ((event.target as Element).closest('input, [role="menu"]')) return;
              event.preventDefault();
              dismiss();
              props.onContextMenu(container.id);
            }}
            onMouseDown={(event) => { interactive.current = !!(event.target as Element).closest('button, input, [role="menu"]'); }}
            onDragStart={(event) => {
              if (interactive.current) return event.preventDefault();
              dismiss();
              event.dataTransfer.effectAllowed = 'move';
              event.dataTransfer.setData('application/x-container-id', container.id);
              setDragged(container);
            }}
            onDragOver={(event) => {
              if (!dragged || dragged.id === container.id) return;
              event.preventDefault();
              event.dataTransfer.dropEffect = 'move';
              const rect = event.currentTarget.getBoundingClientRect();
              const after = event.clientY >= rect.top + rect.height / 2;
              if (drop?.id !== container.id || drop.after !== after) setDrop({ id: container.id, after });
            }}
            onDragLeave={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDrop(null);
            }}
            onDrop={(event) => {
              if (!dragged || drop?.id !== container.id) return;
              event.preventDefault();
              props.onReorderContainer(dragged, drop);
              endDrag();
            }}
            onDragEnd={endDrag}
            onClick={() => props.onActivate(container.id)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') dismiss();
              if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
                event.preventDefault();
                dismiss();
                props.onContextMenu(container.id);
                return;
              }
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                props.onActivate(container.id);
              }
            }}
            role="button"
            tabIndex={0}
          >
            <span className="colorStrip" style={{ background: container.color }}>
              <ContainerNetworkIcon container={container} profilesById={props.profilesById}
                issue={props.networkIssues[container.id]} onRepair={() => props.onShowNetwork(container)} />
            </span>
            {props.editingContainerId === container.id ? (
              <input
                aria-label="容器名称"
                autoFocus
                className="containerNameInput"
                onBlur={() => props.onCommitRenameContainer(container)}
                onChange={(event) => props.onEditingContainerNameChange(event.currentTarget.value)}
                onClick={(event) => event.stopPropagation()}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    props.onCommitRenameContainer(container);
                  }
                  if (event.key === 'Escape') {
                    event.preventDefault();
                    props.onCancelRenameContainer();
                  }
                }}
                value={props.editingContainerName}
              />
            ) : (
              <span>{props.sleepMarkers[container.id] && <SleepIcon marker={props.sleepMarkers[container.id]} />}{container.name}</span>
            )}
            {hovered === container.id && !props.containerMenuId && !props.groupMenuId && !dragged &&
              <SleepTooltip id={container.id} dismiss={dismiss} />}
            {container.note?.trim() && (
              <button
                aria-label={`查看备注 ${container.name}`}
                className="rowIconButton noteIconButton"
                onClick={(event) => {
                  event.stopPropagation();
                  props.onShowNotes(container);
                }}
                type="button"
                title={`查看备注 ${container.name}`}
              >
                <StickyNote size={14} />
              </button>
            )}
            {props.keepAwake.includes(container.id) && <Pin size={13} color="#178397" aria-label="保持运行" />}
            <em>{props.tabCount(container.id)}</em>
            <button
              className="rowIconButton"
              onClick={(event) => {
                event.stopPropagation();
                props.onBeginRenameContainer(container);
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  event.stopPropagation();
                  props.onBeginRenameContainer(container);
                }
              }}
              type="button"
              title={`重命名容器 ${container.name}`}
            >
              <Pencil size={14} />
            </button>
            <button
              className="rowIconButton"
              aria-expanded={props.containerMenuId === container.id}
              aria-haspopup="menu"
              data-floating-trigger="true"
              onClick={(event) => {
                event.stopPropagation();
                props.onToggleContainerMenu(container.id);
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  event.stopPropagation();
                  props.onToggleContainerMenu(container.id);
                }
              }}
              type="button"
              title={`容器操作 ${container.name}`}
            >
              <MoreVertical size={15} />
            </button>
            {props.containerMenuId === container.id && (
              <div ref={positionSidebarMenu} className="containerActionMenu" data-floating-root="true" role="menu"
                onKeyDown={(event) => event.stopPropagation()} onClick={(event) => event.stopPropagation()}
                onMouseOver={(event) => {
                  const button = (event.target as Element).closest('button');
                  if (button) props.onBookmarkAnchor(button.classList.contains('bookmarkMenuTrigger') ? button : null);
                }}>
                <button
                  role="menuitem"
                  type="button"
                  onClick={() => {
                    props.onToggleContainerMenu(container.id);
                    props.onBeginRenameContainer(container);
                  }}
                >
                  <Pencil size={14} />
                  重命名
                </button>
                <button role="menuitem" type="button" onClick={() => props.onShowNotes(container)}>
                  <StickyNote size={14} />
                  编辑备注
                </button>
                <SleepMenuAction id={container.id} sleeping={!!props.sleepMarkers[container.id]} onClose={props.onCloseMenu} />
                <button role="menuitem" type="button" className="bookmarkMenuTrigger" aria-haspopup="dialog"
                  aria-expanded={!!props.bookmarkAnchor}
                  onClick={(event) => props.onBookmarkAnchor(event.currentTarget)}
                  onKeyDown={(event) => {
                    if (event.key === 'ArrowRight') props.onBookmarkAnchor(event.currentTarget);
                  }}>
                  <Star size={14} /> 收藏夹 <ChevronRight size={14} />
                </button>
                <button
                  disabled={props.containers.findIndex((item) => item.id === container.id) <= 0}
                  role="menuitem"
                  type="button"
                  onClick={() => props.onReorderContainer(container, 'up')}
                >
                  <ArrowUp size={14} />
                  上移容器
                </button>
                <button
                  disabled={
                    props.containers.findIndex((item) => item.id === container.id) < 0 ||
                    props.containers.findIndex((item) => item.id === container.id) >= props.containers.length - 1
                  }
                  role="menuitem"
                  type="button"
                  onClick={() => props.onReorderContainer(container, 'down')}
                >
                  <ArrowDown size={14} />
                  下移容器
                </button>
                {props.groups.filter((targetGroup) => targetGroup.id !== container.groupId).length > 0 && (
                  <div className="containerActionMenuDivider" role="separator" />
                )}
                {props.groups
                  .filter((targetGroup) => targetGroup.id !== container.groupId)
                  .map((targetGroup) => (
                    <button
                      key={targetGroup.id}
                      role="menuitem"
                      type="button"
                      onClick={() => props.onMoveContainerToGroup(container, targetGroup.id)}
                    >
                      <MoveRight size={14} />
                      移动到分组 {targetGroup.name}
                    </button>
                  ))}
                <div className="containerActionMenuDivider" role="separator" />
                <button role="menuitem" type="button" onClick={() => props.onShowPermissions(container)}>
                  <Lock size={14} />
                  权限记录
                </button>
                <button role="menuitem" type="button" onClick={() => props.onShowNetwork(container)}>
                  <Cable size={14} /> 网络设置
                </button>
                <button role="menuitem" type="button" onClick={() => props.onToggleKeepAwake(container.id)}>
                  {props.keepAwake.includes(container.id) ? <><Moon size={14} /> 允许自动休眠</> : <><Pin size={14} /> 保持运行</>}
                </button>
                <button role="menuitem" type="button" onClick={() => props.onRequestClearContainer(container)}>
                  <Trash2 size={14} />
                  清空容器数据
                </button>
                <button
                  className="danger"
                  role="menuitem"
                  type="button"
                  onClick={() => props.onRequestDeleteContainer(container)}
                >
                  <Trash2 size={14} />
                  删除容器
                </button>
              </div>
            )}
          </div>
        ))}
    </section>
  );
}

interface ContainerNoteDialogProps {
  container: Container;
  onCancel: () => void;
  onSave: (container: Container, note: string) => void;
}

function ContainerNoteDialog(props: ContainerNoteDialogProps) {
  const [note, setNote] = useState(props.container.note ?? '');
  const hasExistingNote = Boolean(props.container.note?.trim());

  return (
    <div className="dialogScrim" onMouseDown={props.onCancel}>
      <form
        aria-label="容器备注"
        className="createDialog containerNoteDialog"
        data-floating-root="true"
        onMouseDown={(event) => event.stopPropagation()}
        onSubmit={(event) => {
          event.preventDefault();
          props.onSave(props.container, note);
        }}
        role="dialog"
      >
        <h2>容器备注</h2>
        <p className="dialogHint">
          {props.container.name} 的备注会随容器配置明文保存，适合记录账号、密码提示、环境说明或操作注意事项。
        </p>
        <label className="dialogField">
          <span>备注内容</span>
          <textarea
            aria-label="容器备注内容"
            autoFocus
            onChange={(event) => setNote(event.currentTarget.value)}
            placeholder="例如：账号、密码、二次验证说明、客户环境注意事项"
            value={note}
          />
        </label>
        <div className="dialogActions">
          {hasExistingNote && (
            <button className="dangerTextAction" type="button" onClick={() => props.onSave(props.container, '')}>
              清空备注
            </button>
          )}
          <button type="button" onClick={props.onCancel}>
            取消
          </button>
          <button className="primaryAction" type="submit">
            保存备注
          </button>
        </div>
      </form>
    </div>
  );
}

interface DangerConfirmDialogProps {
  action: ConfirmAction;
  onCancel: () => void;
  onConfirm: () => void;
}

interface RefreshConfirmDialogProps {
  isStarting: boolean;
  refreshState: GlobalRefreshState | null;
  tabCount: number;
  onCancel: () => void;
  onConfirm: () => void;
}

function RefreshConfirmDialog(props: RefreshConfirmDialogProps) {
  const state = props.refreshState;
  const processed = state ? state.refreshedTabs + state.failedTabs.length : 0;
  const totalTabs = state?.totalTabs ?? props.tabCount;
  const hasStarted = props.isStarting || state !== null;
  const isRunning = props.isStarting || state?.running === true;
  const progressPercent = totalTabs > 0 ? Math.min(100, Math.round((processed / totalTabs) * 100)) : 100;
  const dialogTitle = !hasStarted
    ? '刷新全部标签？'
    : isRunning
      ? '正在刷新全部标签'
      : state?.failedTabs.length
        ? '刷新完成，有失败项'
        : '刷新完成';

  return (
    <div className="dialogScrim" onMouseDown={props.onCancel}>
      <section
        aria-label="刷新全部标签"
        aria-modal="true"
        className={hasStarted ? 'refreshConfirmDialog isProgress' : 'refreshConfirmDialog'}
        onMouseDown={(event) => event.stopPropagation()}
        role="dialog"
      >
        <div className="refreshDialogIcon">
          <RefreshCw size={21} />
        </div>
        <div className="refreshDialogBody">
          <h2>{dialogTitle}</h2>
          {!hasStarted ? (
            <>
              <p>
                将刷新所有分组下所有容器里的全部标签页（共 <strong>{props.tabCount}</strong>{' '}
                个）。不会改变当前激活容器，也不会清理 cookie、storage 与登录态。
              </p>
              <div className="dialogActions">
                <button type="button" onClick={props.onCancel}>
                  取消
                </button>
                <button className="primaryAction" type="button" onClick={props.onConfirm}>
                  开始刷新
                </button>
              </div>
            </>
          ) : (
            <>
              <p>
                {isRunning ? '正在按顺序刷新标签页，不会一次性并发刷新。' : '已按顺序完成本次全局刷新。'}
                已处理 <strong>{processed}</strong> / <strong>{totalTabs}</strong> 个。
                {state?.failedTabs.length ? ` 失败 ${state.failedTabs.length} 个。` : ''}
              </p>
              <div
                aria-label="刷新进度"
                aria-valuemax={totalTabs}
                aria-valuemin={0}
                aria-valuenow={processed}
                className="refreshProgress"
                role="progressbar"
              >
                <div className="refreshProgressTrack">
                  <div className="refreshProgressFill" style={{ width: `${progressPercent}%` }} />
                </div>
                <div className="refreshProgressMeta">
                  <span>{progressPercent}%</span>
                  <span>
                    {processed}/{totalTabs}
                  </span>
                </div>
              </div>
              <div className="dialogActions">
                {isRunning ? (
                  <button className="primaryAction" disabled type="button">
                    刷新中
                  </button>
                ) : (
                  <button className="primaryAction" type="button" onClick={props.onCancel}>
                    关闭
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      </section>
    </div>
  );
}

interface CreateWorkspaceDialogProps {
  dialog: CreateDialog;
  groups: ContainerGroup[];
  colorChoices: string[];
  newGroupName: string;
  newContainerName: string;
  newContainerColor: string;
  onCancel: () => void;
  onConfirmGroup: () => void;
  onConfirmContainer: () => void;
  onNewGroupNameChange: (name: string) => void;
  onNewContainerNameChange: (name: string) => void;
  onNewContainerColorChange: (color: string) => void;
}

function CreateWorkspaceDialog(props: CreateWorkspaceDialogProps) {
  const dialog = props.dialog;

  if (dialog.type === 'group') {
    return (
      <div className="dialogScrim" onMouseDown={props.onCancel}>
        <form
          aria-label="新建分组"
          className="createDialog createGroupDialog"
          onMouseDown={(event) => event.stopPropagation()}
          onSubmit={(event) => {
            event.preventDefault();
            props.onConfirmGroup();
          }}
          role="dialog"
        >
          <h2>新建分组</h2>
          <input
            autoFocus
            onChange={(event) => props.onNewGroupNameChange(event.currentTarget.value)}
            placeholder="分组名称"
            value={props.newGroupName}
          />
          <div className="dialogActions">
            <button type="button" onClick={props.onCancel}>
              取消
            </button>
            <button className="primaryAction" type="submit">
              创建
            </button>
          </div>
        </form>
      </div>
    );
  }

  const targetGroup = props.groups.find((group) => group.id === dialog.groupId);

  return (
    <div className="dialogScrim" onMouseDown={props.onCancel}>
      <form
        aria-label="新建容器"
        className="createDialog createContainerDialog"
        onMouseDown={(event) => event.stopPropagation()}
        onSubmit={(event) => {
          event.preventDefault();
          props.onConfirmContainer();
        }}
        role="dialog"
      >
        <h2>新建容器</h2>
        <label className="dialogField">
          <span>名称</span>
          <input
            aria-label="新容器名称"
            autoFocus
            onChange={(event) => props.onNewContainerNameChange(event.currentTarget.value)}
            placeholder="例如 Client 4"
            value={props.newContainerName}
          />
        </label>
        <div className="dialogField">
          <span>颜色</span>
          <div className="colorChoiceRow">
            {props.colorChoices.map((color) => (
              <button
                aria-label={`选择颜色 ${color}`}
                aria-pressed={props.newContainerColor === color}
                className="colorChoice"
                key={color}
                onClick={() => props.onNewContainerColorChange(color)}
                style={{ background: color }}
                type="button"
              />
            ))}
          </div>
        </div>
        <div className="dialogField">
          <span>所属分组</span>
          <div className="lockedGroupSummary">{targetGroup?.name ?? '当前分组'}</div>
        </div>
        <div className="dialogActions">
          <button type="button" onClick={props.onCancel}>
            取消
          </button>
          <button className="primaryAction" type="submit">
            创建容器
          </button>
        </div>
      </form>
    </div>
  );
}

function DangerConfirmDialog(props: DangerConfirmDialogProps) {
  let title: string;
  let body: string;
  let confirmLabel: string;

  if (props.action.type === 'clear') {
    title = '清空容器数据';
    body = `将清除 ${props.action.containerName} 的 Cookie、Storage 和缓存。容器、分组、颜色、视口和 DevTools 配置会保留。`;
    confirmLabel = '确认清空';
  } else if (props.action.type === 'delete-group') {
    title = '删除分组';
    body = `将删除空分组 ${props.action.groupName}。分组只负责组织容器，不会清理任何容器数据。`;
    confirmLabel = '确认删除';
  } else {
    title = '删除容器';
    body = `将删除 ${props.action.containerName} 和它的全部标签页，并清理对应本地数据。此操作不可撤销。`;
    confirmLabel = '确认删除';
  }

  return (
    <div className="dialogScrim">
      <section className="dangerDialog" role="dialog" aria-modal="true" aria-label={title}>
        <div className="dangerIcon">
          <AlertTriangle size={20} />
        </div>
        <div className="dangerDialogBody">
          <h2>{title}</h2>
          <p>{body}</p>
          <div className="dangerActions">
            <button type="button" onClick={props.onCancel}>
              取消
            </button>
            <button className="confirmDanger" type="button" onClick={props.onConfirm}>
              {confirmLabel}
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
