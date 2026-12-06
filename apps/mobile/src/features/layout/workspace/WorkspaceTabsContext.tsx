import { readDeviceMark, writeDeviceMark } from "../../threads/personal/deviceMarks";
import { RegistryContext, useAtomMount, useAtomValue } from "@effect/atom-react";
import { AsyncResult, Atom } from "effect/reactivity";
import {
  createContext,
  use,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type ReactNode,
} from "react";

import { mobilePreferencesAtom, saveMobilePreferences } from "../../../state/preferences";
import { useAtomCommand } from "../../../state/use-atom-command";
import {
  isSharedSlotTab,
  effectiveHiddenNavigationTabs,
  resolveSelectedNavigationTab,
} from "./navigation-tab-order";
import {
  initialWorkspaceTabsState,
  resolveWorkspaceTabOrder,
  workspaceTabsReducer,
  type WorkspaceSearchTab,
  type WorkspaceTab,
  type WorkspaceTabsAction,
  type WorkspaceTabsState,
} from "./workspace-tabs-state";
import { useAdaptiveWorkspaceLayout } from "../adaptive-workspace-context";
import { PERSONAL_SHELL } from "../../personal/personal-shell";
import { resolvePersonalSelectedTab } from "../../personal/personal-tabs";

import { shellCachesReadAtom } from "../../../state/shell";
import { workspaceStateAtom } from "../../../state/workspace";
import { needsYouQueueAtom } from "../../personal/needs-you-state";

/** Max time to wait after cached shells load before flipping an empty Needs you launch to Threads. */
const STARTUP_LIVE_WAIT_MS = 600;

// The context carries no tab state, so its value survives tab switches. Every mounted tab reads it,
// and a value that changed per switch re-rendered all of them, hidden ones included.
export type WorkspaceTabsControls = {
  readonly stateAtom: Atom.Atom<WorkspaceTabsState>;
  readonly dispatch: Dispatch<WorkspaceTabsAction>;
  readonly isTabActive: (tab: WorkspaceTab) => boolean;
  readonly bottomClearance: number;
  readonly settingsOpen: boolean;
  /** Increments whenever the user taps the already-selected tab. */
  readonly reselectRevision: number;
  /** Increments whenever the native search bar fires its submit button. */
  readonly searchSubmitRevision: number;
  readonly notifySearchSubmit: () => void;
  readonly getScrollOffset: (tab: WorkspaceSearchTab) => number;
  readonly recordScrollOffset: (tab: WorkspaceSearchTab, offset: number) => void;
  /** Leaves search and returns the list to where it was when search began. */
  readonly cancelSearch: (tab: WorkspaceSearchTab) => void;
};

export const WorkspaceTabsContext = createContext<WorkspaceTabsControls | null>(null);

const noWorkspaceTabsAtom = Atom.make<WorkspaceTabsState | null>(null);

export function useWorkspaceTabControls() {
  return use(WorkspaceTabsContext);
}

/** Re-renders only when the selected value changes, unlike `useWorkspaceTabs`. */
export function useWorkspaceTabsSelector<A>(
  select: (state: WorkspaceTabsState) => A,
): A | undefined {
  const controls = use(WorkspaceTabsContext);
  return useAtomValue(controls?.stateAtom ?? noWorkspaceTabsAtom, (state) =>
    state === null ? undefined : select(state),
  );
}

/** The whole tab state. Re-renders on every tab change, so tab panes use the selector instead. */
export function useWorkspaceTabs() {
  const controls = use(WorkspaceTabsContext);
  const state = useWorkspaceTabsSelector((current) => current);
  return useMemo(() => (controls && state ? { ...controls, state } : null), [controls, state]);
}

type MobilePreferencesResult = Atom.Type<typeof mobilePreferencesAtom>;

/** Moves the selection off a tab the user has hidden or that no longer exists. */
function resolveWorkspaceTabsSelection(
  state: WorkspaceTabsState,
  preferences: MobilePreferencesResult,
): WorkspaceTabsState {
  // The personal shell has no hidden or reordered tabs; its layout rule applies in `state` below.
  if (PERSONAL_SHELL) return state;
  const saved = AsyncResult.isSuccess(preferences) ? preferences.value : undefined;
  const order = resolveWorkspaceTabOrder(saved?.navigationTabOrder);
  const hidden = effectiveHiddenNavigationTabs(
    saved?.hiddenNavigationTabs,
    state.selectedTab,
    saved?.sharedSlotTab,
  );
  const selected = resolveSelectedNavigationTab(order, hidden, state.selectedTab);
  return selected && selected !== state.selectedTab
    ? workspaceTabsReducer(state, { type: "select", tab: selected })
    : state;
}

// One model per provider. Handlers on frozen screens keep stale closures, so
// they read the current selection from the registry at call time.
function createWorkspaceTabsModel(selectedTab: WorkspaceTab | undefined, usesSplitView: boolean) {
  const stored = Atom.make(initialWorkspaceTabsState(selectedTab));
  const splitView = Atom.make(usesSplitView);
  const reselectRevision = Atom.make(0);
  const searchSubmitRevision = Atom.make(0);
  const scrollOffsets: Record<WorkspaceSearchTab, number> = {
    threads: 0,
    pullRequests: 0,
    issues: 0,
    workflows: 0,
    usage: 0,
    needsYou: 0,
    session: 0,
    settings: 0,
  };
  const resolved = Atom.make((get) =>
    resolveWorkspaceTabsSelection(get(stored), get(mobilePreferencesAtom)),
  );
  return {
    stored,
    splitView,
    reselectRevision,
    searchSubmitRevision,
    resolved,
    // Beside a sidebar Needs you lives at the top of Threads, so its tab shows Threads.
    state: Atom.make((get): WorkspaceTabsState => {
      const current = get(resolved);
      if (!PERSONAL_SHELL) return current;
      const selected = resolvePersonalSelectedTab(current.selectedTab, get(splitView));
      return selected === current.selectedTab ? current : { ...current, selectedTab: selected };
    }),
    getScrollOffset: (tab: WorkspaceSearchTab) => scrollOffsets[tab],
    recordScrollOffset: (tab: WorkspaceSearchTab, offset: number) => {
      scrollOffsets[tab] = offset;
    },
  };
}

export function WorkspaceTabsProvider(props: {
  readonly children: ReactNode;
  readonly settingsOpen?: boolean;
  readonly initialTab?: WorkspaceTab;
}) {
  const registry = use(RegistryContext);
  const { layout } = useAdaptiveWorkspaceLayout();
  const [resumeSession] = useState(
    () => PERSONAL_SHELL && readDeviceMark("session.foreground") === true,
  );
  const [model] = useState(() =>
    createWorkspaceTabsModel(
      props.initialTab ?? (resumeSession ? "session" : PERSONAL_SHELL ? "needsYou" : undefined),
      layout.usesSplitView,
    ),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the personal tab rule reads the split view from the registry so tab panes re-render only through their selectors
  useLayoutEffect(() => {
    registry.set(model.splitView, layout.usesSplitView);
  }, [registry, model, layout.usesSplitView]);
  const startupTabPending = useRef(
    PERSONAL_SHELL && !resumeSession && props.initialTab === undefined,
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- resolves the launch tab once Needs you items appear or the first live snapshot / 600ms window settles empty
  useLayoutEffect(() => {
    if (!startupTabPending.current) return;
    let fallbackTimer: ReturnType<typeof setTimeout> | null = null;
    const clearFallback = () => {
      if (fallbackTimer !== null) {
        clearTimeout(fallbackTimer);
        fallbackTimer = null;
      }
    };
    const flipToThreadsIfEmpty = () => {
      if (!startupTabPending.current) return;
      startupTabPending.current = false;
      clearFallback();
      if (registry.get(needsYouQueueAtom).length === 0) {
        registry.set(
          model.stored,
          workspaceTabsReducer(registry.get(model.stored), { type: "select", tab: "threads" }),
        );
      }
    };
    const evaluate = () => {
      if (!startupTabPending.current) return;
      if (registry.get(needsYouQueueAtom).length > 0) {
        startupTabPending.current = false;
        clearFallback();
        return;
      }
      if (!registry.get(shellCachesReadAtom)) return;
      const ws = registry.get(workspaceStateAtom);
      const liveSettled =
        !ws.isLoadingConnections &&
        (!ws.hasConnections ||
          (ws.hasReadyEnvironment &&
            ws.hasLoadedShellSnapshot &&
            !ws.hasPendingShellSnapshot &&
            !ws.hasSyncingConnectedEnvironment));
      if (liveSettled) {
        flipToThreadsIfEmpty();
        return;
      }
      if (fallbackTimer === null) {
        fallbackTimer = setTimeout(flipToThreadsIfEmpty, STARTUP_LIVE_WAIT_MS);
      }
    };
    const unsubQueue = registry.subscribe(needsYouQueueAtom, evaluate);
    const unsubCache = registry.subscribe(shellCachesReadAtom, evaluate);
    const unsubWorkspace = registry.subscribe(workspaceStateAtom, evaluate);
    evaluate();
    return () => {
      clearFallback();
      unsubQueue();
      unsubCache();
      unsubWorkspace();
    };
  }, [registry, model]);
  // Keeps the tab state alive without re-rendering this provider on each change.
  useAtomMount(model.state);
  const reselectRevision = useAtomValue(model.reselectRevision);
  const searchSubmitRevision = useAtomValue(model.searchSubmitRevision);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const dispatch = (action: WorkspaceTabsAction) => {
    if (action.type === "select" || action.type === "search") {
      startupTabPending.current = false;
      if (PERSONAL_SHELL)
        writeDeviceMark("session.foreground", action.type === "select" && action.tab === "session");
    }
    if (action.type === "select" && !(props.settingsOpen ?? false)) {
      const splitView = registry.get(model.splitView);
      const currentActive = registry.get(model.state).selectedTab;
      const targetActive = PERSONAL_SHELL
        ? resolvePersonalSelectedTab(action.tab, splitView)
        : action.tab;
      if (currentActive === targetActive) {
        registry.set(model.reselectRevision, registry.get(model.reselectRevision) + 1);
      }
    }
    registry.set(model.stored, workspaceTabsReducer(registry.get(model.resolved), action));
    if (action.type === "select" && isSharedSlotTab(action.tab))
      void savePreferences({ sharedSlotTab: action.tab });
  };
  const notifySearchSubmit = () => {
    registry.set(model.searchSubmitRevision, registry.get(model.searchSubmitRevision) + 1);
  };
  const context: WorkspaceTabsControls = {
    stateAtom: model.state,
    dispatch,
    isTabActive: (tab: WorkspaceTab) => registry.get(model.state).selectedTab === tab,
    bottomClearance: 0,
    settingsOpen: props.settingsOpen ?? false,
    reselectRevision,
    searchSubmitRevision,
    notifySearchSubmit,
    getScrollOffset: model.getScrollOffset,
    recordScrollOffset: model.recordScrollOffset,
    cancelSearch: (tab: WorkspaceSearchTab) => {
      model.recordScrollOffset(tab, registry.get(model.resolved).tabs[tab].searchEntryOffset);
      dispatch({ type: "cancel", tab });
    },
  };
  return <WorkspaceTabsContext value={context}>{props.children}</WorkspaceTabsContext>;
}
