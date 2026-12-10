import { useGT, useMessages } from "gt-react-native";

import { useContentTopInset } from "../../components/ui/useBarInset";
import { usePaneRole } from "../../components/ui/Pane";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { useActiveNewTask } from "../../state/active-new-task";
import { appAtomRegistry } from "../../state/atom-registry";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import type { ThreadMoveDestination } from "../threads/threadOrder";
import type { LegendListRef, LegendListState } from "@legendapp/list/react-native";
import { AnimatedLegendList } from "@legendapp/list/reanimated";
import { THREAD_LIST_ROW_LAYOUT } from "../threads/threadListAnimations";
import {
  type EnvironmentProject,
  type EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import { pickableProjectGroups } from "@t3tools/client-runtime/state/project-grouping";
import { threadSearchMatchKey } from "@t3tools/client-runtime/state/thread-search";
import {
  AuthOrchestrationOperateScope,
  type EnvironmentId,
  type SidebarProjectGroupingMode,
} from "@t3tools/contracts";
import { threadFolderIdOf } from "@t3tools/client-runtime/state/thread-folders";
import { canSnooze, resolveSnoozePresets } from "@t3tools/client-runtime/state/thread-settled";
import { useAtomValue } from "@effect/atom-react";
import {
  use,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import { SidebarDensityContext } from "../layout/duo-sidebar-width";
import {
  ActionSheetIOS,
  Platform,
  ScrollView,
  useWindowDimensions,
  View,
  type ScrollViewProps,
  type GestureResponderEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";
import { NativeScrollViewMarker as ScrollViewMarker } from "../../native/NativeScrollViewMarker";
import { GestureDetector, useNativeGesture } from "react-native-gesture-handler";
import type { SwipeableMethods } from "react-native-gesture-handler/ReanimatedSwipeable";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { cn } from "../../lib/cn";
import {
  ANDROID_READING_MAX_WIDTH,
  deriveCenteredContentHorizontalPadding,
} from "../../lib/layout";
import { EmptyState } from "../../components/ui/EmptyState";
import { FloatingActionButton } from "../../components/ui/FloatingActionButton";
import type { WorkspaceEnvironment, WorkspaceState } from "../../state/workspaceModel";
import { useSavedEnvironmentLabels } from "../../state/use-remote-environment-registry";
import { scopedProjectKey, scopedThreadKey } from "../../lib/scopedEntities";
import { NativePrimaryColumnContext } from "../../native/v5-workspace-context";
import { nativeHeaderScrollEdgeEffects } from "../../native/scrollEdgeEffects";
import {
  useDeviceType,
  useNativeColumnLayoutMetrics,
  useNativeLayoutMetrics,
} from "../../native/native-layout-metrics";
import { DUO_TAB_RAIL_CLEARANCE, duoTabRailBottom } from "../layout/workspace/duo-rail-geometry";
import { useAskT3 } from "../threads/useAskT3";
import { AskT3Pill, ASK_T3_PILL_HEIGHT } from "./AskT3Pill";
import { ThreadsLargeTitle, usesThreadsLargeTitle } from "./ThreadsLargeTitle";
import { resolveThreadsTitleSubtitle } from "./threads-title-subtitle";
import { useWorkspaceConnectionStatusLabel } from "./WorkspaceConnectionTitle";
import { useWorkspaceListEmptyTopInset } from "../layout/workspace/workspace-list-insets";
import { useNativeWorkspaceColumnsSupported } from "../../native/NativeWorkspaceColumns";
import { requestThreadMessageJump } from "../threads/threadMessageJump";
import { useThreadListSearchMatches } from "../threads/useThreadListSearchMatches";
import {
  useThreadListProjectFolders,
  useThreadListV2,
  useThreadListV2SnoozePresets,
} from "../threads/useThreadListV2";
import { useSidebarRowThreadKey } from "../threads/useSidebarRowThreadKey";
import { useThreadListNow } from "../threads/use-thread-list-now";
import { useSearchScrollRestoration } from "../layout/workspace/useSearchScrollRestoration";
import { useThreadJumpShortcuts } from "../keyboard/threadKeyboardShortcuts";
import {
  getPendingThreadOrder,
  threadDropBusyAtom,
  usePendingThreadOrder,
} from "../../state/thread-order";
import { readEnvironmentScope } from "../../state/session";
import { steadyShellsHoldingAtom } from "../../state/threads";
import { moveThreadsToFolder, reorderThreadFolders } from "../personal/folders/threadFolderActions";
import { PERSONAL_SHELL } from "../personal/personal-shell";
import { CustomSnoozeSheet } from "../threads/CustomSnoozeSheet";
import {
  ThreadListDragOverlay,
  ThreadListDragRow,
  threadListDragSection,
  useThreadListDrag,
  type ThreadListDragSource,
  type ThreadListDrop,
} from "./ThreadListDrag";
import { threadListEnvironmentsAtom } from "../../state/presentation";
import { threadRowPermissionsAtom } from "../../state/thread-row-permissions-atom";
import { DEFAULT_THREAD_ROW_PERMISSIONS } from "../../state/thread-row-permissions";
import type { PendingNewTask } from "../../state/use-pending-new-tasks";
import { useQueuedThreadKeys } from "../../state/use-thread-outbox";
import { showMoreOlderSettled } from "../../state/olderSettledShelf";
import { useThreadRowLayout } from "../threads/thread-row-layout";
import {
  renderThreadListV2ProjectFolderRow,
  ThreadListV2PendingRow,
  ThreadListV2Row,
  ThreadListV2SettledShelfHeader,
  ThreadListV2ShowMoreRow,
  ThreadListV2SnoozedShelfHeader,
  ThreadListV2WorkingShelfHeader,
} from "../threads/thread-list-v2-items";
import { useThreadRowProviderInstanceResolver } from "../threads/thread-provider-instance";
import { useOpenThreadPullRequests } from "../threads/use-open-thread-pull-requests";
import type { ThreadPrPresentation } from "../../state/thread-pr-presentation";
import {
  threadListV2ListItemsAreEqual,
  THREAD_LIST_V2_SETTLED_INITIAL_COUNT,
  THREAD_LIST_V2_SETTLED_PAGE_COUNT,
} from "../threads/threadListV2";
import {
  insertThreadListShelfSpacer,
  ThreadListV2ShelfSpacer,
  useThreadListShelfAnchor,
  type ThreadListV2ShelfSpacerItem,
} from "../threads/thread-list-shelf-anchor";
import { useThreadListScrollAnchor } from "../threads/thread-list-scroll-anchor";
import { useThreadListV2ShelfPreferences } from "../threads/use-thread-list-v2-shelf-preferences";
import type { HomeListFilterMenuEnvironment } from "./home-list-filter-menu";
import {
  buildHomeProjectScopes,
  homeProjectIconFallbacksByKey,
  findHomeProjectScope,
  type HomeProjectSortOrder,
  sortHomeProjectScopes,
} from "./homeThreadList";
import { createSwipeRowActivation } from "./swipe-row-activation";
import { SwipeableScrollGateProvider, useSwipeableScrollGate } from "./thread-swipe-actions";
import { FabTopContext, useFabScroll } from "./FabScrollContext";
import { useAndroidFloatingTabs } from "../settings/appearance/AppearancePreferencesProvider";
import { holdLaunchSplashForHomeRows, settleLaunchSplashHomeRows } from "./home-launch-splash";
import {
  useWorkspaceTabControls,
  useWorkspaceTabsSelector,
} from "../layout/workspace/WorkspaceTabsContext";
import { ThreadListFilters } from "./ThreadListFilters";
import { deriveHomeEmptyState } from "./home-empty-state";
import { ThreadFolderRow, useCollapsedThreadFolderIds } from "../personal/folders/ThreadFolderRow";
import { useThreadRowFolders } from "../personal/folders/threadRowMenu";
import {
  homeThreadListItemsAreEqual,
  canFileThreadListRow,
  withThreadListFolders,
  type HomeThreadListItem,
} from "../personal/folders/threadListFolders";
import { resolveThreadListV2RowStatus } from "../threads/threadListV2";
import { threadCanArchive } from "./threadArchive";
import { ConversationSearchPanel } from "../personal/search/ConversationSearchPanel";

interface HomeScreenProps {
  /** Whether this list is the one on screen; see `useHomeRouteVisible`. */
  readonly visible: boolean;
  /** Content above the thread rows, such as the iPad sidebar's Needs you section. */
  readonly listTop?: ReactNode;
  /** How far above the bottom the list must end to stay clear of the notice pill. */
  readonly noticeClearance: number;
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly pendingTasks: ReadonlyArray<PendingNewTask>;
  readonly catalogState: WorkspaceState;
  readonly environments: ReadonlyArray<
    HomeListFilterMenuEnvironment & Pick<WorkspaceEnvironment, "connectionState">
  >;
  readonly searchQuery: string;
  readonly selectedEnvironmentId: EnvironmentId | null;
  readonly selectedProjectKey: string | null;
  readonly projectSortOrder: HomeProjectSortOrder;
  readonly projectGroupingMode: SidebarProjectGroupingMode;
  readonly onSearchQueryChange: (query: string) => void;
  readonly onOpenConversationSearchResult: (
    params: ReactNavigation.RootParamList["Thread"],
  ) => void;
  readonly onEnvironmentChange: (environmentId: EnvironmentId | null) => void;
  readonly onProjectChange: (projectKey: string | null) => void;
  readonly onAddConnection: () => void;
  /** Opens environment settings from the large title's connection line. */
  readonly onOpenEnvironments?: () => void;
  readonly onOpenSettings: () => void;
  readonly onStartNewTask: () => void;
  readonly onSelectThread: (thread: EnvironmentThreadShell) => void;
  readonly onArchiveThread: (thread: EnvironmentThreadShell) => void;
  readonly onDeleteThread: (thread: EnvironmentThreadShell) => void;
  readonly onSettleThread: (thread: EnvironmentThreadShell) => Promise<boolean>;
  readonly onSnoozeThread: (
    thread: EnvironmentThreadShell,
    snoozedUntil: string,
  ) => Promise<boolean>;
  readonly onUnsnoozeThread: (thread: EnvironmentThreadShell) => Promise<boolean>;
  readonly onUnsettleThread: (thread: EnvironmentThreadShell) => void;
  readonly onPinThread: (thread: EnvironmentThreadShell) => Promise<boolean>;
  readonly onUnpinThread: (thread: EnvironmentThreadShell) => Promise<boolean>;
  readonly onSetThreadAutoSettle: (
    thread: EnvironmentThreadShell,
    enabled: boolean,
  ) => Promise<boolean>;
  readonly onMoveThread: (
    thread: EnvironmentThreadShell,
    direction: ThreadMoveDestination,
  ) => Promise<boolean>;
  readonly onRenameThread: (thread: EnvironmentThreadShell) => void;
  readonly onRegenerateThreadTitle: (thread: EnvironmentThreadShell) => Promise<boolean>;
  readonly onSelectPendingTask: (pendingTask: PendingNewTask) => void;
  readonly onDeletePendingTask: (pendingTask: PendingNewTask) => void;
  readonly onNewThreadOnBranch: (thread: EnvironmentThreadShell) => void;
  readonly onNewThreadInProject: (project: EnvironmentProject) => void;
}

const ESTIMATED_THREAD_LIST_V2_ROW_HEIGHT = 72;

type HomeListItem = HomeThreadListItem | ThreadListV2ShelfSpacerItem;
// About five rows each side: every mounted row is a heavy tree, so a larger
// buffer costs more on each list change than it saves on a fast fling.
const THREAD_LIST_V2_DRAW_DISTANCE = 400;

interface ListScrollTarget {
  readonly index: number;
  readonly viewOffset: number;
}

const ANDROID_LIST_TOP_SPACER_HEIGHT = 16;

/** The row at the top of the list and how far it sits from the viewport's top edge. */
function createListScrollAnchor() {
  let anchor: { readonly key: string; readonly viewOffset: number } | null = null;
  return {
    record: (state: LegendListState | undefined) => {
      const row = state?.data[state.start] as { readonly key: string } | undefined;
      if (!state || !row) return;
      // Row positions exclude the list header (the spacer below); the scroll offset includes it.
      const top = state.positionAtIndex(state.start) + ANDROID_LIST_TOP_SPACER_HEIGHT;
      anchor = { key: row.key, viewOffset: top - state.scroll };
    },
    resolve: (rows: ReadonlyArray<{ readonly key: string }>): ListScrollTarget | undefined => {
      if (!anchor) return undefined;
      const key = anchor.key;
      const index = rows.findIndex((row) => row.key === key);
      return index < 0 ? undefined : { index, viewOffset: anchor.viewOffset };
    },
  };
}

function HomeTopContentSpacer() {
  return <View style={{ height: ANDROID_LIST_TOP_SPACER_HEIGHT }} />;
}

function HomeScrollView(props: ComponentProps<typeof ScrollView>) {
  const primaryColumn = use(NativePrimaryColumnContext);
  const sidebarSurface = usePaneRole() === "sidebar" && primaryColumn !== null;
  if (Platform.OS !== "ios") return <ScrollView {...props} />;

  // Register the scroll view explicitly; layout and header siblings hide it from UIKit.
  return (
    <ScrollViewMarker
      style={{ flex: 1 }}
      scrollEdgeEffects={{
        ...nativeHeaderScrollEdgeEffects(Platform.OS, Platform.Version),
        top: Number.parseInt(String(Platform.Version), 10) >= 27 ? "automatic" : "soft",
      }}
    >
      <ScrollView
        {...props}
        // UIKit's scroll-edge material needs the scroll view's own surface color.
        className={cn(props.className, sidebarSurface ? "bg-drawer" : "bg-screen")}
      />
    </ScrollViewMarker>
  );
}

function renderHomeScrollView(props: ScrollViewProps) {
  // The list passes its content and ref in these props; keep the marker inside the real ScrollView.
  return <HomeScrollView {...props} />;
}

export function HomeScreen(props: HomeScreenProps) {
  const gt = useGT();
  const rowLayout = useThreadRowLayout();
  const m = useMessages();
  const usesNativeWorkspaceColumns = useNativeWorkspaceColumnsSupported();
  const workspace = useWorkspaceTabControls();
  const threadsTab = useWorkspaceTabsSelector((state) => state.tabs.threads);
  const [initialScrollOffset] = useState(() => workspace?.getScrollOffset("threads") ?? 0);
  const [scrollAnchor] = useState(createListScrollAnchor);
  const primaryColumn = use(NativePrimaryColumnContext);
  const sidebarSurface = usePaneRole() === "sidebar" && primaryColumn !== null;
  const contentBackground = sidebarSurface ? "bg-drawer" : "bg-screen";
  const containerClassName = cn(
    "flex-1",
    Platform.OS === "android" ? "bg-header" : contentBackground,
  );
  const columnMetrics = useNativeColumnLayoutMetrics();
  const activeNewTask = useActiveNewTask();
  const sidebarRowThreadKey = useSidebarRowThreadKey(primaryColumn?.selectedThreadKey ?? null);
  const selectedThreadKey = activeNewTask ? null : sidebarRowThreadKey;
  const fullSwipeWidth = primaryColumn && columnMetrics ? columnMetrics.width - 20 : undefined;
  const queuedThreadKeys = useQueuedThreadKeys();
  const openSwipeableRef = useRef<SwipeableMethods | null>(null);
  const homeScrollGesture = useNativeGesture();
  const insets = useSafeAreaInsets();
  const deviceType = useDeviceType();
  const largeTitle = usesThreadsLargeTitle(deviceType);
  const connectionStatusLabel = useWorkspaceConnectionStatusLabel();
  const askT3 = useAskT3();
  const contentTopInset = useContentTopInset();
  const emptyTopInset = useWorkspaceListEmptyTopInset();
  const fabTop = use(FabTopContext);
  const floatingTabsEnabled = useAndroidFloatingTabs();
  // NativeColumnContent already insets the column's sides. The window's insets include the Duo's
  // vertical bar, so falling back to them before a hidden tab measures reserves that bar twice.
  const contentSideInsets = usesNativeWorkspaceColumns ? columnMetrics?.safeArea : undefined;
  // Wide Android lists need reading-width gutters to clear edges and camera cutouts.
  const { width: windowWidth } = useWindowDimensions();
  const androidListGutter =
    Platform.OS === "android"
      ? deriveCenteredContentHorizontalPadding({
          viewportWidth: windowWidth,
          maxContentWidth: ANDROID_READING_MAX_WIDTH,
          minimumPadding: 0,
        })
      : 0;
  const iosBottomClearance = Math.max(
    columnMetrics?.safeArea.bottom ?? insets.bottom,
    24,
    workspace?.bottomClearance ?? 0,
  );
  const searchEnvironmentIds =
    props.selectedEnvironmentId === null
      ? props.environments
          .filter((environment) => environment.connectionState === "connected")
          .map((environment) => environment.environmentId)
      : props.environments.some(
            (environment) =>
              environment.environmentId === props.selectedEnvironmentId &&
              environment.connectionState === "connected",
          )
        ? [props.selectedEnvironmentId]
        : [];
  const handleSwipeableWillOpen = (methods: SwipeableMethods) => {
    if (openSwipeableRef.current !== methods) {
      openSwipeableRef.current?.close();
      openSwipeableRef.current = methods;
    }
  };

  const handleSwipeableClose = (methods: SwipeableMethods) => {
    if (openSwipeableRef.current === methods) {
      openSwipeableRef.current = null;
    }
  };

  const handleScrollBeginDrag = () => {
    openSwipeableRef.current?.close();
  };
  const openThreadPullRequests = useOpenThreadPullRequests();
  const handleOpenThreadPullRequests = (
    thread: EnvironmentThreadShell,
    pr: ThreadPrPresentation,
  ) => {
    openSwipeableRef.current?.close();
    openThreadPullRequests(thread, pr);
  };
  const onFabScroll = useFabScroll();
  const listRef = useRef<LegendListRef>(null);
  const searchMode = threadsTab?.searchMode;
  const restoredOffset = threadsTab?.scrollOffset;
  useSearchScrollRestoration(searchMode, () => {
    if (restoredOffset === undefined) return;
    void listRef.current?.scrollToOffset({
      offset: restoredOffset - contentTopInset,
      animated: false,
    });
  });
  const [swipeRowActivation] = useState(() => createSwipeRowActivation());
  const reselectRevision = workspace?.reselectRevision;
  const lastReselectRevisionRef = useRef(reselectRevision);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls the thread list back to top when the active Threads tab is tapped again
  useEffect(() => {
    if (reselectRevision === undefined || reselectRevision === lastReselectRevisionRef.current) {
      return;
    }
    lastReselectRevisionRef.current = reselectRevision;
    if (!props.visible) return;
    void listRef.current?.scrollToOffset({
      offset: Platform.OS === "ios" ? -contentTopInset : 0,
      animated: true,
    });
  }, [contentTopInset, props.visible, reselectRevision]);
  const activateVisibleRows = (rows: ReadonlyArray<{ readonly key: string }>) => {
    const state = listRef.current?.getState();
    if (state === undefined || !(state.end >= 0)) return;
    swipeRowActivation.activate(
      rows.slice(Math.max(0, state.start - 2), state.end + 3).map((row) => row.key),
    );
  };
  // Status-bar, accessibility and programmatic scrolls bypass the gate; activate visible rows after settling.
  const activationTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears the row activation timer on unmount
  useEffect(() => () => clearTimeout(activationTimerRef.current), []);
  const hasSearchQuery = props.searchQuery.trim().length > 0;
  const handleListScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    drag.refresh();
    onFabScroll?.(event);
    // A shrinking result list clamps the offset; keep the pre-search position for the list's remount.
    if (!hasSearchQuery) {
      workspace?.recordScrollOffset(
        "threads",
        Math.max(0, event.nativeEvent.contentOffset.y + contentTopInset),
      );
      if (Platform.OS === "android") scrollAnchor.record(listRef.current?.getState());
    }
    clearTimeout(activationTimerRef.current);
    activationTimerRef.current = setTimeout(
      () => activateVisibleRows(listRef.current?.getState().data ?? []),
      200,
    );
  };
  const trackListTouches = (event: GestureResponderEvent, started: boolean) => {
    const { changedTouches, touches } = event.nativeEvent;
    swipeRowActivation.trackTouches(
      started ? changedTouches.map((touch) => String(touch.identifier)) : [],
      touches.map((touch) => String(touch.identifier)),
    );
  };
  const { swipeEnabled, scrollGateHandlers } = useSwipeableScrollGate({
    onScroll: handleListScroll,
    onScrollBeginDrag: handleScrollBeginDrag,
  });

  const { projects, selectedEnvironmentId, projectGroupingMode } = props;
  const projectScopes = useMemo(
    () =>
      buildHomeProjectScopes(
        {
          projects,
          environmentId: selectedEnvironmentId,
          projectGroupingMode,
        },
        m,
      ),
    [projects, selectedEnvironmentId, projectGroupingMode, m],
  );
  const projectIconFallbacksByKey = useMemo(
    () => homeProjectIconFallbacksByKey(projectScopes),
    [projectScopes],
  );
  const projectByKey = useMemo(() => {
    const map = new Map<string, EnvironmentProject>();
    for (const project of projects) {
      map.set(scopedProjectKey(project.environmentId, project.id), project);
    }
    return map;
  }, [projects]);

  const v2ProjectScopeKey = props.selectedProjectKey;
  // An archived project's filter reads as all projects, matching the filter menu.
  const v2ScopedProjectGroup = findHomeProjectScope(
    pickableProjectGroups(projectScopes),
    v2ProjectScopeKey,
  );
  const v2ProjectTitleByProjectKey = useMemo(
    () =>
      new Map(
        projectScopes.flatMap((scope) =>
          scope.projectRefs.map(
            (projectRef) =>
              [
                scopedProjectKey(projectRef.environmentId, projectRef.projectId),
                scope.title,
              ] as const,
          ),
        ),
      ),
    [projectScopes],
  );
  const environmentLabelsById = useSavedEnvironmentLabels();
  const {
    search: threadSearch,
    searchMatches: threadSearchMatchByKey,
    projectTitleByKey: searchProjectTitleByKey,
    environmentLabelById: searchEnvironmentLabelById,
  } = useThreadListSearchMatches({
    threads: props.threads,
    projects: props.projects,
    environmentLabelsById,
    environmentIds: searchEnvironmentIds,
    projectRefs: v2ScopedProjectGroup?.projectRefs ?? null,
    query: props.searchQuery,
  });
  const handleSettleThread = props.onSettleThread;
  const handleSnoozeThread = props.onSnoozeThread;
  const handleUnsnoozeThread = props.onUnsnoozeThread;
  const handlePinThread = props.onPinThread;
  const handleMoveThread = props.onMoveThread;
  const handleUnpinThread = props.onUnpinThread;
  const handleSetThreadAutoSettle = props.onSetThreadAutoSettle;
  const handleRegenerateThreadTitle = props.onRegenerateThreadTitle;
  const handleRenameThread = props.onRenameThread;
  const handleDeleteThread = props.onDeleteThread;
  const handleUnsettleThread = props.onUnsettleThread;
  const [settledVisibleCount, setSettledVisibleCount] = useState(
    THREAD_LIST_V2_SETTLED_INITIAL_COUNT,
  );
  const settledResetKey = `${props.selectedEnvironmentId ?? "all"}:${v2ProjectScopeKey ?? "all"}:${props.searchQuery.trim()}`;
  const [lastSettledResetKey, setLastSettledResetKey] = useState(settledResetKey);
  if (lastSettledResetKey !== settledResetKey) {
    setLastSettledResetKey(settledResetKey);
    setSettledVisibleCount(THREAD_LIST_V2_SETTLED_INITIAL_COUNT);
  }
  const showMoreSettled = () =>
    setSettledVisibleCount((count) => count + THREAD_LIST_V2_SETTLED_PAGE_COUNT);
  const {
    loaded: shelfPreferencesLoaded,
    settledShelfExpanded,
    snoozedShelfExpanded,
    workingShelfEnabled,
    workingShelfExpanded,
    boringSidebarEnabled,
    collapsedProjectFolderKeys,
    toggleSettledShelf,
    toggleSnoozedShelf,
    toggleWorkingShelf,
    toggleProjectFolder,
  } = useThreadListV2ShelfPreferences();
  const {
    projectFolders,
    scopeByKey: folderScopeByKey,
    preferredProjectKey: preferredFolderProjectKey,
    toggleShowAll: toggleProjectFolderShowAll,
    resolveNewThreadProject,
  } = useThreadListProjectFolders({
    enabled: boringSidebarEnabled,
    projectScopes,
    threads: props.threads,
    filterScope: v2ScopedProjectGroup,
    collapsedKeys: collapsedProjectFolderKeys,
    selectedThreadKey,
  });
  const now = useThreadListNow(props.threads, props.visible);
  const {
    providersByEnvironmentId,
    machineByEnvironmentId,
    settlementEnvironmentIds,
    snoozeEnvironmentIds,
    snoozePresetsByEnvironmentId,
    pinningEnvironmentIds,
    autoSettleOptOutEnvironmentIds,
    pinReorderEnvironmentIds,
    activeReorderEnvironmentIds,
    titleRegenerationEnvironmentIds,
  } = useAtomValue(threadListEnvironmentsAtom);
  const rowPermissionsByEnvironmentId = useAtomValue(threadRowPermissionsAtom);
  const { locale: snoozeMenuLocale, presetsByEnvironment: resolvedSnoozePresets } =
    useThreadListV2SnoozePresets(snoozePresetsByEnvironmentId, now);
  const resolveProviderInstance = useThreadRowProviderInstanceResolver(providersByEnvironmentId);
  const pendingOrder = usePendingThreadOrder();
  const threadFolders = useThreadRowFolders();
  const folderIds = useMemo(
    () => new Set(threadFolders.map((folder) => folder.id)),
    [threadFolders],
  );
  const {
    layout: threadListV2Layout,
    items: threadListV2Items,
    contentOnlyThreadKeys,
    olderSettledShelf,
  } = useThreadListV2({
    threads: props.threads,
    pendingTasks: props.pendingTasks,
    environmentId: props.selectedEnvironmentId,
    projectRefs: v2ScopedProjectGroup === null ? null : v2ScopedProjectGroup.projectRefs,
    searchQuery: props.searchQuery,
    searchMatches: threadSearchMatchByKey,
    projectTitleByKey: searchProjectTitleByKey,
    ...(searchEnvironmentLabelById === undefined
      ? {}
      : { environmentLabelById: searchEnvironmentLabelById }),
    settlementEnvironmentIds,
    snoozeEnvironmentIds,
    pinReorderEnvironmentIds,
    activeReorderEnvironmentIds,
    queuedThreadKeys,
    settledLimit: settledVisibleCount,
    now,
    pendingOrder,
    shelfPreferencesLoaded,
    folderIds: hasSearchQuery ? undefined : folderIds,
    workingShelfEnabled,
    workingShelfExpanded,
    projectFolders,
    snoozedShelfExpanded,
    settledShelfExpanded,
    selectedThreadKey,
  });
  // Called as `props.onSelectThread(...)`, the compiler would cache this handler on the whole
  // props object, which is new on every render of Home's parent.
  const { onSelectThread, onNewThreadInProject } = props;
  // A row listed for a message match opens the thread at that message, by
  // tap or by shortcut.
  const selectThread = (thread: EnvironmentThreadShell) => {
    const key = threadSearchMatchKey({ environmentId: thread.environmentId, threadId: thread.id });
    const messageId = contentOnlyThreadKeys.has(key)
      ? threadSearchMatchByKey.get(key)?.messageId
      : undefined;
    if (messageId) {
      requestThreadMessageJump(scopedThreadKey(thread.environmentId, thread.id), messageId);
    }
    onSelectThread(thread);
  };
  const collapsedFolderIds = useCollapsedThreadFolderIds();
  const foldersFiltered = v2ScopedProjectGroup !== null || props.selectedEnvironmentId !== null;
  // Searching lists matches flat; otherwise filed threads retain their folder while working.
  const homeItems = useMemo(
    () =>
      hasSearchQuery
        ? threadListV2Items
        : withThreadListFolders(threadListV2Items, {
            folders: threadFolders,
            collapsedFolderIds,
            canFile: canFileThreadListRow,
            keepSelectionInFolder: true,
            onlyNonEmpty: foldersFiltered,
            selectedThreadKey,
          }),
    [
      collapsedFolderIds,
      foldersFiltered,
      hasSearchQuery,
      selectedThreadKey,
      threadFolders,
      threadListV2Items,
    ],
  );
  const homeListItems = insertThreadListShelfSpacer<HomeThreadListItem>(homeItems);
  const hasAnyThreads =
    props.threads.some((thread) => thread.archivedAt === null) ||
    props.pendingTasks.length > 0 ||
    threadListV2Layout.settledCount > 0 ||
    (boringSidebarEnabled &&
      (props.projects.some((project) => project.pinnedAt != null && project.archivedAt == null) ||
        v2ScopedProjectGroup !== null ||
        (threadListV2Layout.projectFolders?.length ?? 0) > 0));
  // The folded Duo's Ask T3 pill floats at the rail's height; the list scrolls clear of it.
  const showsAskPill =
    PERSONAL_SHELL && deviceType === "duo-folded" && !sidebarSurface && !hasSearchQuery;
  // Sits beside the rail and on its bottom line, as the thread composer does.
  const rootMetrics = useNativeLayoutMetrics();
  const railEdge = rootMetrics?.verticalBarEdge ?? "none";
  const askPillInset = (edge: "left" | "right") =>
    (contentSideInsets?.[edge] ?? 0) +
    (rootMetrics && railEdge === edge
      ? Math.max(16, DUO_TAB_RAIL_CLEARANCE - rootMetrics.safeArea[edge])
      : 16);
  const askPillBottom = duoTabRailBottom(rootMetrics?.bottomBarInset, insets.bottom);
  const listPaddingBottom = Math.max(
    props.noticeClearance,
    showsAskPill ? askPillBottom + ASK_T3_PILL_HEIGHT + 16 : 0,
    Platform.OS === "ios"
      ? iosBottomClearance
      : floatingTabsEnabled && workspace
        ? workspace.bottomClearance
        : Math.max(insets.bottom, 16, (fabTop ?? 0) + 12),
  );
  const listMounted = hasAnyThreads && (Platform.OS !== "android" || threadListV2Items.length > 0);
  // Android unmounts the list for an empty search. A remount measures rows afresh, so a pixel
  // offset drifts; anchor on the row that was at the top when returning to the unfiltered list.
  const [lastListMounted, setLastListMounted] = useState(listMounted);
  const [remountScrollIndex, setRemountScrollIndex] = useState<ListScrollTarget | undefined>();
  if (lastListMounted !== listMounted) {
    setLastListMounted(listMounted);
    setRemountScrollIndex(
      listMounted && Platform.OS === "android" && !hasSearchQuery
        ? scrollAnchor.resolve(homeListItems)
        : undefined,
    );
  }
  const shelfAnchor = useThreadListShelfAnchor({
    listRef,
    listMounted,
    estimatedItemSize: ESTIMATED_THREAD_LIST_V2_ROW_HEIGHT,
    nativeTopInset: Platform.OS === "ios" ? contentTopInset : 0,
    paddingBottom: listPaddingBottom,
    hasShelves: homeListItems !== homeItems,
  });
  const { bindContainer, maintainVisibleContentPosition } = useThreadListScrollAnchor(
    homeListItems,
    props.visible &&
      !hasSearchQuery &&
      (searchMode === undefined || searchMode === "resting") &&
      pendingOrder === null &&
      activeNewTask === null &&
      shelfPreferencesLoaded,
    props.selectedEnvironmentId,
    v2ScopedProjectGroup?.key ?? null,
    () => listRef.current?.getState(),
  );
  useThreadJumpShortcuts(homeItems, selectThread, props.onSelectPendingTask);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the list's visible range after commit to enable swipe gestures on those rows
  useEffect(() => {
    if (swipeEnabled.get()) activateVisibleRows(homeListItems);
  }, [activateVisibleRows, homeListItems, swipeEnabled]);

  // Row layout (the drag handles and folder row height) must not depend on `props.visible`:
  // visibility settles after the first paint, and flipping it resized every folder row.
  const dragEnabled = PERSONAL_SHELL && Platform.OS === "ios" && !hasSearchQuery;
  const folderRows = homeItems.filter((item) => item.type === "personal-folder");
  const canReorderFolders = dragEnabled && folderRows.length > 1;
  const [snoozeDrop, setSnoozeDrop] = useState<EnvironmentThreadShell | null>(null);
  const folderDropId = (row: HomeThreadListItem | undefined) =>
    row?.type === "personal-folder"
      ? row.folder.id
      : row?.type === "v2-thread"
        ? row.folderId
        : undefined;
  const canDrop = (source: ThreadListDragSource, drop: ThreadListDrop) => {
    const { thread } = source.item;
    const id = thread.environmentId;
    if (
      appAtomRegistry.get(threadDropBusyAtom) ||
      getPendingThreadOrder() ||
      appAtomRegistry.get(steadyShellsHoldingAtom) ||
      !readEnvironmentScope(id, AuthOrchestrationOperateScope)
    )
      return false;
    const from = threadListDragSection(source);
    switch (drop.section) {
      case "folder": {
        const folder = folderDropId(drop.row);
        return (
          folder !== undefined &&
          folderIds.has(folder) &&
          (from !== "active" || threadFolderIdOf(thread.source.tags, folderIds) !== folder) &&
          (from === "active" || activeReorderEnvironmentIds.has(id)) &&
          source.item.wokeAt === null &&
          resolveThreadListV2RowStatus(thread) === "ready"
        );
      }
      case "snoozed":
        return from !== "snoozed" && snoozeEnvironmentIds.has(id) && canSnooze(thread, { now });
      case "archive":
        return PERSONAL_SHELL && threadCanArchive(thread.runtime);
      case "settled":
        return !PERSONAL_SHELL && from !== "settled" && settlementEnvironmentIds.has(id);
      case "pinned":
        return pinReorderEnvironmentIds.has(id) && (from !== "pinned" || drop.row !== undefined);
      case "active":
        return (
          (from === "active" && source.folderId !== undefined) ||
          (activeReorderEnvironmentIds.has(id) &&
            (from !== "active" || (!workingShelfEnabled && drop.row !== undefined)))
        );
    }
  };
  const promptSnoozeDrop = (thread: EnvironmentThreadShell) => {
    if (Platform.OS !== "ios") {
      setSnoozeDrop(thread);
      return;
    }
    const configured = snoozePresetsByEnvironmentId.get(thread.environmentId);
    const presets = resolveSnoozePresets(new Date(), configured ? { presets: configured } : {}, m);
    if (presets.length === 0) {
      setSnoozeDrop(thread);
      return;
    }
    const customIndex = presets.length;
    const cancelIndex = presets.length + 1;
    ActionSheetIOS.showActionSheetWithOptions(
      {
        title: gt`Snooze until`,
        options: [
          ...presets.map((preset) => `${preset.label} (${preset.whenLabel})`),
          gt({ context: "custom snooze time" })`Custom…`,
          gt`Cancel`,
        ],
        cancelButtonIndex: cancelIndex,
      },
      (buttonIndex) => {
        if (buttonIndex === customIndex) {
          setSnoozeDrop(thread);
          return;
        }
        const picked = presets[buttonIndex];
        if (picked) void handleSnoozeThread(thread, picked.snoozedUntil);
      },
    );
  };
  const dropThread = async (source: ThreadListDragSource, drop: ThreadListDrop) => {
    const { thread } = source.item;
    const from = threadListDragSection(source);
    const { section } = drop;
    if (section === "archive") {
      props.onArchiveThread(thread);
      return;
    }
    if (section === "snoozed") {
      promptSnoozeDrop(thread);
      return;
    }
    if (section === "folder") {
      const folder = folderDropId(drop.row);
      if (!folder) return;
      if (
        from !== "active" &&
        !(await handleMoveThread(thread, {
          section: "active",
          targetId: null,
          placement: "before",
        }))
      )
        return;
      await moveThreadsToFolder([thread], folder, false);
      return;
    }
    if (section === "active" && from === "active" && source.folderId) {
      const unfiled = await moveThreadsToFolder([thread], null, false);
      if (!unfiled) return;
      const target = drop.row;
      if (
        !workingShelfEnabled &&
        activeReorderEnvironmentIds.has(thread.environmentId) &&
        target?.type === "v2-thread"
      ) {
        const targetId = scopedThreadKey(target.item.thread.environmentId, target.item.thread.id);
        await handleMoveThread(thread, { section: "active", targetId, placement: drop.placement });
      }
      return;
    }
    const target = drop.row;
    const targetId =
      section !== "settled" &&
      (section !== "active" || !workingShelfEnabled) &&
      target?.type === "v2-thread"
        ? scopedThreadKey(target.item.thread.environmentId, target.item.thread.id)
        : null;
    if (await handleMoveThread(thread, { section, targetId, placement: drop.placement })) {
      if (section === "active" && threadFolderIdOf(thread.source.tags, folderIds) !== null)
        await moveThreadsToFolder([thread], null, false);
    }
  };
  const drag = useThreadListDrag({
    list: listRef,
    enabled: dragEnabled && props.visible,
    canReorderActive: !workingShelfEnabled,
    topInset: contentTopInset,
    bottomInset: iosBottomClearance,
    canDrop,
    onDrop: dropThread,
    onReorderFolder: reorderThreadFolders,
    onLift: handleScrollBeginDrag,
  });

  const homeItemsAreEqual = (previous: HomeListItem, item: HomeListItem): boolean => {
    if (previous.type === "v2-shelf-spacer" || item.type === "v2-shelf-spacer") {
      return previous.type === item.type;
    }
    return homeThreadListItemsAreEqual(previous, item, threadListV2ListItemsAreEqual);
  };

  const renderV2Item = ({ item }: { readonly item: HomeListItem }) => {
    if (item.type === "v2-shelf-spacer") {
      return <ThreadListV2ShelfSpacer store={shelfAnchor.store} />;
    }
    if (item.type === "personal-folder") {
      const folderIndex = folderRows.findIndex((row) => row.key === item.key);
      const row = (
        <ThreadFolderRow
          folder={item.folder}
          count={item.count}
          expanded={item.expanded}
          pane={sidebarSurface ? "sidebar" : "screen"}
          reorderEnabled={canReorderFolders}
          previousFolderId={folderRows[folderIndex - 1]?.folder.id}
          nextFolderId={folderRows[folderIndex + 1]?.folder.id}
        />
      );
      return canReorderFolders ? (
        <ThreadListDragRow
          item={item}
          scrollGesture={homeScrollGesture}
          lifted={drag.lifted?.source.key === item.key}
          fingerY={drag.fingerY}
          onStart={drag.start}
          onUpdate={drag.update}
          onFinish={drag.finish}
        >
          {row}
        </ThreadListDragRow>
      ) : (
        row
      );
    }
    if (item.type === "v2-pending") {
      const pendingProject = item.pendingTask.projectId;
      const pendingScopeKey =
        pendingProject === undefined
          ? undefined
          : scopedProjectKey(item.pendingTask.environmentId, pendingProject);
      return (
        <ThreadListV2PendingRow
          pane={sidebarSurface ? "sidebar" : "screen"}
          pendingTask={item.pendingTask}
          selected={
            activeNewTask?.pendingKey === item.pendingTask.key ||
            (item.pendingTask.kind === "pending" &&
              scopedThreadKey(item.pendingTask.environmentId, item.pendingTask.message.threadId) ===
                selectedThreadKey)
          }
          project={
            pendingScopeKey === undefined ? null : (projectByKey.get(pendingScopeKey) ?? null)
          }
          projectIconFallbacks={
            pendingScopeKey === undefined
              ? undefined
              : projectIconFallbacksByKey.get(pendingScopeKey)
          }
          environmentLabel={
            environmentLabelsById.size > 1
              ? (environmentLabelsById.get(item.pendingTask.environmentId) ?? null)
              : null
          }
          environmentMachine={machineByEnvironmentId.get(item.pendingTask.environmentId)}
          showPendingDivider={item.showPendingDivider}
          showTrailingDivider={item.showTrailingDivider}
          onSelectPendingTask={props.onSelectPendingTask}
          onDeletePendingTask={props.onDeletePendingTask}
          fullSwipeWidth={fullSwipeWidth}
          onSwipeableClose={handleSwipeableClose}
          onSwipeableWillOpen={handleSwipeableWillOpen}
          simultaneousSwipeGesture={homeScrollGesture}
          activationKey={item.key}
        />
      );
    }
    if (item.type === "v2-project-folder" || item.type === "v2-project-folder-more") {
      return renderThreadListV2ProjectFolderRow({
        item,
        scopeByKey: folderScopeByKey,
        resolveNewThreadProject: (scope) =>
          resolveNewThreadProject(
            scope,
            (id) => rowPermissionsByEnvironmentId.get(id)?.canOperateThread ?? false,
          ),
        onNewThreadInProject,
        onToggle: toggleProjectFolder,
        onToggleShowAll: toggleProjectFolderShowAll,
        pane: sidebarSurface ? "sidebar" : "screen",
      });
    }
    if (item.type === "v2-working-shelf") {
      return (
        <ThreadListV2WorkingShelfHeader
          count={item.count}
          disabled={item.disabled}
          expanded={item.expanded}
          onToggle={toggleWorkingShelf}
          pane={sidebarSurface ? "sidebar" : "screen"}
        />
      );
    }
    if (item.type === "v2-snoozed-shelf") {
      return (
        <ThreadListV2SnoozedShelfHeader
          count={item.count}
          disabled={item.disabled}
          expanded={item.expanded}
          onToggle={toggleSnoozedShelf}
          pane={sidebarSurface ? "sidebar" : "screen"}
        />
      );
    }
    if (item.type === "v2-settled-shelf") {
      return (
        <ThreadListV2SettledShelfHeader
          count={item.count}
          disabled={item.disabled}
          expanded={item.expanded}
          onToggle={toggleSettledShelf}
          pane={sidebarSurface ? "sidebar" : "screen"}
        />
      );
    }
    const thread = item.item.thread;
    const rowPermissions =
      rowPermissionsByEnvironmentId.get(thread.environmentId) ?? DEFAULT_THREAD_ROW_PERMISSIONS;
    const directDrag =
      dragEnabled &&
      !(item.folderId !== undefined && item.item.pinned) &&
      readEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope);
    const row = (
      <ThreadListV2Row
        directDrag={directDrag}
        inFolder={item.folderId !== undefined}
        isLastInFolder={item.isLastInFolder === true}
        rowLayout={rowLayout}
        pane={sidebarSurface ? "sidebar" : "screen"}
        selected={scopedThreadKey(thread.environmentId, thread.id) === selectedThreadKey}
        fullSwipeWidth={fullSwipeWidth}
        onNewThreadOnBranch={props.onNewThreadOnBranch}
        thread={thread}
        variant={item.item.variant}
        outline={item.item.outline}
        hasQueuedMessages={item.hasQueuedMessages}
        snoozed={item.item.snoozed}
        pinned={item.item.pinned}
        wokeAt={item.item.wokeAt}
        snoozePresetMinute={item.snoozePresetMinute}
        resolvedSnoozePresets={
          item.snoozePresetMinute === undefined
            ? undefined
            : resolvedSnoozePresets.get(thread.environmentId)
        }
        snoozeWakeLabelText={item.snoozeWakeLabelText}
        timeLabel={item.timeLabel}
        showTrailingDivider={item.showTrailingDivider}
        project={projectByKey.get(scopedProjectKey(thread.environmentId, thread.projectId)) ?? null}
        projectIconFallbacks={projectIconFallbacksByKey.get(
          scopedProjectKey(thread.environmentId, thread.projectId),
        )}
        providerInstance={resolveProviderInstance(thread)}
        providers={providersByEnvironmentId.get(thread.environmentId)}
        environmentLabel={
          environmentLabelsById.size > 1
            ? (environmentLabelsById.get(thread.environmentId) ?? null)
            : null
        }
        environmentMachine={machineByEnvironmentId.get(thread.environmentId)}
        searchMatch={
          // Only rows listed for their messages show one and open at it.
          contentOnlyThreadKeys.has(
            threadSearchMatchKey({ environmentId: thread.environmentId, threadId: thread.id }),
          )
            ? threadSearchMatchByKey.get(
                threadSearchMatchKey({ environmentId: thread.environmentId, threadId: thread.id }),
              )
            : undefined
        }
        searchQuery={threadSearch.query}
        onSelectThread={selectThread}
        onOpenThreadPullRequests={handleOpenThreadPullRequests}
        onDeleteThread={handleDeleteThread}
        onArchiveThread={props.onArchiveThread}
        onRenameThread={handleRenameThread}
        onRegenerateThreadTitle={handleRegenerateThreadTitle}
        titleRegenerationSupported={titleRegenerationEnvironmentIds.has(thread.environmentId)}
        canOperateThread={rowPermissions.canOperateThread}
        triageOnly={rowPermissions.triageOnly}
        canShareWithGuest={rowPermissions.canShareWithGuest}
        canMoveThreads={rowPermissions.canMoveThreads}
        settlementSupported={settlementEnvironmentIds.has(thread.environmentId)}
        onSettleThread={handleSettleThread}
        snoozeSupported={snoozeEnvironmentIds.has(thread.environmentId)}
        snoozePresets={snoozePresetsByEnvironmentId.get(thread.environmentId)}
        pinningSupported={pinningEnvironmentIds.has(thread.environmentId)}
        autoSettleOptOutSupported={autoSettleOptOutEnvironmentIds.has(thread.environmentId)}
        reorderSupported={item.reorderSupported}
        canMoveUp={item.canMoveUp}
        canMoveDown={item.canMoveDown}
        onSnoozeThread={handleSnoozeThread}
        onUnsnoozeThread={handleUnsnoozeThread}
        onUnsettleThread={handleUnsettleThread}
        onPinThread={handlePinThread}
        onUnpinThread={handleUnpinThread}
        onSetThreadAutoSettle={handleSetThreadAutoSettle}
        onMoveThread={handleMoveThread}
        onSwipeableClose={handleSwipeableClose}
        onSwipeableWillOpen={handleSwipeableWillOpen}
        simultaneousSwipeGesture={homeScrollGesture}
        activationKey={item.key}
      />
    );
    return directDrag ? (
      <ThreadListDragRow
        item={item}
        scrollGesture={homeScrollGesture}
        lifted={drag.lifted?.source.key === item.key}
        fingerY={drag.fingerY}
        onStart={drag.start}
        onUpdate={drag.update}
        onFinish={drag.finish}
      >
        {row}
      </ThreadListDragRow>
    ) : (
      row
    );
  };
  const v2KeyExtractor = (item: HomeListItem) => item.key;

  const liftedKey = drag.lifted?.source.key;
  // extraData changes invalidate every visible row; put reorder support and the minute clock on items to limit updates.
  const v2ExtraData = useMemo(
    () => ({
      liftedKey,
      canReorderFolders,
      snoozeMenuLocale,
      activeNewTask,
      projectByKey,
      projectIconFallbacksByKey,
      projectTitleByProjectKey: v2ProjectTitleByProjectKey,
      providersByEnvironmentId,
      machineByEnvironmentId,
      settlementEnvironmentIds,
      snoozeEnvironmentIds,
      pinningEnvironmentIds,
      autoSettleOptOutEnvironmentIds,
      titleRegenerationEnvironmentIds,
      snoozePresetsByEnvironmentId,
      rowPermissionsByEnvironmentId,
      environmentLabelsById,
      searchQuery: props.searchQuery,
      selectedThreadKey,
      preferredFolderProjectKey,
      folderScopeByKey,
      threadSearchMatchByKey,
      rowLayout,
      workingShelfEnabled,
    }),
    [
      liftedKey,
      canReorderFolders,
      snoozeMenuLocale,
      activeNewTask,
      projectByKey,
      projectIconFallbacksByKey,
      v2ProjectTitleByProjectKey,
      providersByEnvironmentId,
      machineByEnvironmentId,
      settlementEnvironmentIds,
      snoozeEnvironmentIds,
      pinningEnvironmentIds,
      autoSettleOptOutEnvironmentIds,
      titleRegenerationEnvironmentIds,
      snoozePresetsByEnvironmentId,
      rowPermissionsByEnvironmentId,
      environmentLabelsById,
      props.searchQuery,
      selectedThreadKey,
      preferredFolderProjectKey,
      folderScopeByKey,
      threadSearchMatchByKey,
      rowLayout,
      workingShelfEnabled,
    ],
  );

  // A hidden list gets no layout, so it never reports its rows as laid out.
  const hasRowsToLayOut = props.visible && hasAnyThreads && threadListV2Items.length > 0;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- holds the native launch splash, which is outside React, until the rows are gone or this list unmounts; a layout effect runs before the splash hides in this commit
  useLayoutEffect(() => {
    return hasRowsToLayOut ? holdLaunchSplashForHomeRows() : undefined;
  }, [hasRowsToLayOut]);
  const selectedEnvironmentLabel =
    props.selectedEnvironmentId === null
      ? null
      : (environmentLabelsById.get(props.selectedEnvironmentId) ?? "this environment");
  const emptyState = deriveHomeEmptyState(props.catalogState, props.projects.length, m);

  if (!hasAnyThreads) {
    return (
      <View className={containerClassName}>
        <ScreenContent surface={sidebarSurface ? "drawer" : "screen"}>
          <View
            className={cn(
              "flex-1 items-center justify-center px-8",
              Platform.OS !== "android" && contentBackground,
            )}
            style={{
              paddingBottom:
                Platform.OS === "ios" ? iosBottomClearance : Math.max(insets.bottom, 24),
              paddingTop: emptyTopInset,
              paddingLeft: 32 + (contentSideInsets?.left ?? 0),
              paddingRight: 32 + (contentSideInsets?.right ?? 0),
            }}
          >
            <View className="w-full max-w-[430px]">
              <EmptyState
                title={emptyState.title}
                detail={emptyState.detail}
                actionLabel={emptyState.showsAddEnvironment ? gt`Add environment` : undefined}
                onAction={emptyState.showsAddEnvironment ? props.onAddConnection : undefined}
                action={
                  Platform.OS === "android" && emptyState.showsAddEnvironment ? (
                    <FloatingActionButton
                      label={gt`Add environment`}
                      icon="plus"
                      variant="extended"
                      tone="primary"
                      onPress={props.onAddConnection}
                    />
                  ) : undefined
                }
                variant="plain"
              />
              {emptyState.loading ? (
                <View className="mt-4 items-center">
                  <AppActivityIndicator colorClassName="accent-icon-muted" />
                </View>
              ) : null}
            </View>
          </View>
        </ScreenContent>
      </View>
    );
  }

  const listHeader = Platform.OS === "ios" ? undefined : <HomeTopContentSpacer />;

  const { viewport, measureViewport, measureHeader } = drag;
  const narrowSidebar = use(SidebarDensityContext) === "narrow";
  const runningCount = largeTitle
    ? props.threads.filter((thread) => {
        if (thread.archivedAt !== null) return false;
        const status = resolveThreadListV2RowStatus(thread);
        return status === "working" || status === "preparing";
      }).length
    : 0;
  const v2ListHeader = (
    <View onLayout={measureHeader}>
      {listHeader}
      {largeTitle ? (
        <ThreadsLargeTitle
          compact={sidebarSurface}
          subtitle={resolveThreadsTitleSubtitle(
            {
              environments: props.environments,
              selectedEnvironmentId: props.selectedEnvironmentId,
              runningCount,
              connectionStatusLabel,
            },
            m,
          )}
          onOpenEnvironments={props.onOpenEnvironments ?? props.onAddConnection}
        />
      ) : null}
      {/* The unfolded Duo's narrow sidebar drops the filter chips; the list keeps its filter. */}
      {Platform.OS === "ios" && workspace && !narrowSidebar ? (
        <ThreadListFilters
          gutter={sidebarSurface ? 8 : 0}
          environments={props.environments}
          projects={pickableProjectGroups(
            sortHomeProjectScopes({
              scopes: projectScopes,
              threads: props.threads,
              pendingTasks: [],
              projectSortOrder: "updated_at",
            }),
          ).map((scope) => ({
            key: scope.key,
            label: scope.title,
          }))}
          selectedEnvironmentId={props.selectedEnvironmentId}
          selectedProjectKey={props.selectedProjectKey}
          onEnvironmentChange={props.onEnvironmentChange}
          onProjectChange={props.onProjectChange}
        />
      ) : null}
      {props.listTop}
      {hasSearchQuery ? (
        <ConversationSearchPanel
          query={props.searchQuery}
          onOpenThread={props.onOpenConversationSearchResult}
        />
      ) : null}
    </View>
  );

  const v2ListEmpty =
    hasSearchQuery && threadSearch.isPending ? (
      <EmptyState
        title={gt`Searching thread messages…`}
        detail={gt`Looking for "${{ query: props.searchQuery }}" in messages.`}
        variant={Platform.OS === "android" ? "plain" : undefined}
      />
    ) : hasSearchQuery && threadSearch.failed ? (
      <EmptyState
        title={gt`Search failed`}
        detail={gt`Couldn't search messages for "${{ query: props.searchQuery }}". Change the search to try again.`}
        variant={Platform.OS === "android" ? "plain" : undefined}
      />
    ) : hasSearchQuery ? (
      <EmptyState
        title={gt`No results`}
        detail={gt`No threads matching "${{ query: props.searchQuery }}".`}
        variant={Platform.OS === "android" ? "plain" : undefined}
      />
    ) : v2ScopedProjectGroup !== null ? (
      <EmptyState
        title={gt`No threads in ${{ name: v2ScopedProjectGroup.title }}`}
        detail={gt`Choose another project or create a new task.`}
        variant={Platform.OS === "android" ? "plain" : undefined}
      />
    ) : selectedEnvironmentLabel ? (
      <EmptyState
        title={gt`No threads in ${{ name: selectedEnvironmentLabel }}`}
        detail={gt`Choose another environment or create a new task.`}
        variant={Platform.OS === "android" ? "plain" : undefined}
      />
    ) : (
      <EmptyState
        title={gt`No threads yet`}
        detail={gt`Create a task to start a new coding session.`}
        variant={Platform.OS === "android" ? "plain" : undefined}
      />
    );

  if (Platform.OS === "android" && threadListV2Items.length === 0) {
    return (
      <ScreenContent surface="screen">
        <View
          className="flex-1 items-center justify-center px-4"
          style={{ paddingBottom: insets.bottom }}
        >
          {v2ListEmpty}
        </View>
      </ScreenContent>
    );
  }

  return (
    <View ref={bindContainer} className={containerClassName}>
      <ScreenContent surface="screen">
        <View
          ref={viewport}
          onLayout={measureViewport}
          collapsable={false}
          className={cn("flex-1", Platform.OS !== "android" && contentBackground)}
        >
          <SwipeableScrollGateProvider
            enabled={drag.lifted === null ? swipeEnabled : false}
            activation={swipeRowActivation}
          >
            <GestureDetector gesture={homeScrollGesture}>
              <AnimatedLegendList
                itemLayoutAnimation={THREAD_LIST_ROW_LAYOUT}
                ref={listRef}
                onLayout={shelfAnchor.sync}
                onLoad={() => {
                  settleLaunchSplashHomeRows();
                  shelfAnchor.sync();
                  activateVisibleRows(homeListItems);
                }}
                onTouchStart={(event) => trackListTouches(event, true)}
                onTouchEnd={(event) => trackListTouches(event, false)}
                onTouchCancel={(event) => trackListTouches(event, false)}
                renderScrollComponent={Platform.OS === "ios" ? renderHomeScrollView : undefined}
                data={homeListItems}
                renderItem={renderV2Item}
                keyExtractor={v2KeyExtractor}
                getItemType={(item) =>
                  item.type === "v2-thread" ? `v2-thread:${item.item.variant}` : item.type
                }
                itemsAreEqual={homeItemsAreEqual}
                estimatedItemSize={ESTIMATED_THREAD_LIST_V2_ROW_HEIGHT}
                drawDistance={THREAD_LIST_V2_DRAW_DISTANCE}
                maintainVisibleContentPosition={maintainVisibleContentPosition}
                recycleItems
                alwaysRender={drag.lifted ? { keys: [drag.lifted.source.key] } : undefined}
                scrollEnabled={drag.lifted === null}
                extraData={v2ExtraData}
                ListHeaderComponent={v2ListHeader}
                // Lifted above the rows so an iOS filter menu's dismissal morph is not covered.
                ListHeaderComponentStyle={{ zIndex: 1 }}
                ListFooterComponent={
                  settledShelfExpanded && threadListV2Layout.hiddenSettledCount > 0 ? (
                    <ThreadListV2ShowMoreRow
                      pane={sidebarSurface ? "sidebar" : "screen"}
                      hiddenCount={threadListV2Layout.hiddenSettledCount}
                      {...(olderSettledShelf.loading
                        ? { state: "loading" as const }
                        : olderSettledShelf.failed
                          ? { state: "failed" as const }
                          : {})}
                      onPress={() => showMoreOlderSettled(olderSettledShelf, showMoreSettled)}
                    />
                  ) : null
                }
                ListEmptyComponent={v2ListEmpty}
                style={{ flex: 1 }}
                automaticallyAdjustsScrollIndicatorInsets={Platform.OS === "ios"}
                contentInsetAdjustmentBehavior="never"
                contentInset={Platform.OS === "ios" ? { top: contentTopInset } : undefined}
                initialScrollIndex={remountScrollIndex}
                initialScrollOffset={
                  remountScrollIndex === undefined && initialScrollOffset > 0
                    ? initialScrollOffset - contentTopInset
                    : undefined
                }
                showsVerticalScrollIndicator={false}
                keyboardDismissMode="on-drag"
                keyboardShouldPersistTaps="handled"
                {...scrollGateHandlers}
                scrollEventThrottle={16}
                contentContainerStyle={{
                  paddingLeft:
                    (contentSideInsets?.left ?? 0) + (sidebarSurface ? 8 : 0) + androidListGutter,
                  paddingRight:
                    (contentSideInsets?.right ?? 0) + (sidebarSurface ? 8 : 0) + androidListGutter,
                  paddingBottom: listPaddingBottom,
                }}
              />
            </GestureDetector>
          </SwipeableScrollGateProvider>
          {showsAskPill ? (
            <AskT3Pill
              left={askPillInset("left")}
              right={askPillInset("right")}
              bottom={askPillBottom}
              onNewThread={props.onStartNewTask}
              onAskByVoice={askT3}
            />
          ) : null}
          {drag.lifted ? (
            <ThreadListDragOverlay
              title={
                drag.lifted.source.type === "personal-folder"
                  ? drag.lifted.source.folder.name
                  : drag.lifted.source.item.thread.title
              }
              actions={drag.lifted.actions}
              origin={drag.lifted.origin}
              bounds={drag.lifted.bounds}

              bottomInset={iosBottomClearance}
              targetKeyStore={drag.targetKeyStore}
              fingerY={drag.fingerY}
              viewportY={drag.viewportY}
              topInset={contentTopInset}
              outline={drag.outline}
            />
          ) : null}
          {snoozeDrop ? (
            <CustomSnoozeSheet
              onClose={() => setSnoozeDrop(null)}
              onSnooze={(until) => {
                void handleSnoozeThread(snoozeDrop, until);
              }}
            />
          ) : null}
        </View>
      </ScreenContent>
    </View>
  );
}
