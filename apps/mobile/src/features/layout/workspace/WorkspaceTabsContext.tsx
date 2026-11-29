import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { AsyncResult, Atom } from "effect/reactivity";
import {
  createContext,
  use,
  useLayoutEffect,
  useRef,
  useState,
  type Dispatch,
  type ReactNode,
} from "react";

import { mobilePreferencesAtom, saveMobilePreferences } from "../../../state/preferences";
import { useAtomCommand } from "../../../state/use-atom-command";
import {
  isSharedSlotTab,
  sharedSlotAbsentee,
  navigationCustomizationAvailable,
  resolveHiddenNavigationTabs,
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
import { needsYouQueueAtom } from "../../personal/needs-you-state";

export const WorkspaceTabsContext = createContext<{
  readonly state: WorkspaceTabsState;
  readonly dispatch: Dispatch<WorkspaceTabsAction>;
  readonly isTabActive: (tab: WorkspaceTab) => boolean;
  readonly bottomClearance: number;
  readonly settingsOpen: boolean;
  readonly getScrollOffset: (tab: WorkspaceSearchTab) => number;
  readonly recordScrollOffset: (tab: WorkspaceSearchTab, offset: number) => void;
  /** Leaves search and returns the list to where it was when search began. */
  readonly cancelSearch: (tab: WorkspaceSearchTab) => void;
} | null>(null);

export function useWorkspaceTabs() {
  return use(WorkspaceTabsContext);
}

type MobilePreferencesResult = Atom.Type<typeof mobilePreferencesAtom>;

/** Moves the selection off a tab the user has hidden or that no longer exists. */
function resolveWorkspaceTabsSelection(
  state: WorkspaceTabsState,
  preferences: MobilePreferencesResult,
): WorkspaceTabsState {
  // The personal shell has no hidden or reordered tabs; its layout rule applies in the provider.
  if (PERSONAL_SHELL) return state;
  const saved = AsyncResult.isSuccess(preferences) ? preferences.value : undefined;
  const order = resolveWorkspaceTabOrder(saved?.navigationTabOrder);
  const hidden = [
    ...(navigationCustomizationAvailable()
      ? resolveHiddenNavigationTabs(saved?.hiddenNavigationTabs)
      : []),
    sharedSlotAbsentee(state.selectedTab, saved?.sharedSlotTab),
  ];
  const selected = resolveSelectedNavigationTab(order, hidden, state.selectedTab);
  return selected && selected !== state.selectedTab
    ? workspaceTabsReducer(state, { type: "select", tab: selected })
    : state;
}

// One model per provider. Handlers on frozen screens keep stale closures, so
// they read the current selection from the registry at call time.
function createWorkspaceTabsModel(selectedTab?: WorkspaceTab) {
  const stored = Atom.make(initialWorkspaceTabsState(selectedTab));
  const scrollOffsets: Record<WorkspaceSearchTab, number> = {
    threads: 0,
    pullRequests: 0,
    issues: 0,
    workflows: 0,
    usage: 0,
    needsYou: 0,
    session: 0,
    today: 0,
    settings: 0,
  };
  return {
    stored,
    resolved: Atom.make((get) =>
      resolveWorkspaceTabsSelection(get(stored), get(mobilePreferencesAtom)),
    ),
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
  const [model] = useState(() => createWorkspaceTabsModel(props.initialTab));
  const startupTabPending = useRef(PERSONAL_SHELL && props.initialTab === undefined);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- selects the launch tab once the persisted environment shells are readable
  useLayoutEffect(() => {
    if (!startupTabPending.current) return;
    const selectLaunchTab = (ready: boolean) => {
      if (!ready || !startupTabPending.current) return;
      startupTabPending.current = false;
      if (registry.get(needsYouQueueAtom).length > 0) {
        registry.set(
          model.stored,
          workspaceTabsReducer(registry.get(model.stored), { type: "select", tab: "needsYou" }),
        );
      }
    };
    return registry.subscribe(shellCachesReadAtom, selectLaunchTab, { immediate: true });
  }, [registry, model]);
  const { layout } = useAdaptiveWorkspaceLayout();
  const resolved = useAtomValue(model.resolved);
  // Beside a sidebar Needs you lives at the top of Threads, so its tab shows Threads.
  const personalTab = PERSONAL_SHELL
    ? resolvePersonalSelectedTab(resolved.selectedTab, layout.usesSplitView)
    : resolved.selectedTab;
  const state =
    personalTab === resolved.selectedTab ? resolved : { ...resolved, selectedTab: personalTab };
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const dispatch = (action: WorkspaceTabsAction) => {
    if (action.type === "select" || action.type === "search") startupTabPending.current = false;
    registry.set(model.stored, workspaceTabsReducer(registry.get(model.resolved), action));
    if (action.type === "select" && isSharedSlotTab(action.tab))
      void savePreferences({ sharedSlotTab: action.tab });
  };
  const context = {
    state,
    dispatch,
    isTabActive: (tab: WorkspaceTab) =>
      (PERSONAL_SHELL
        ? resolvePersonalSelectedTab(registry.get(model.resolved).selectedTab, layout.usesSplitView)
        : registry.get(model.resolved).selectedTab) === tab,
    bottomClearance: 0,
    settingsOpen: props.settingsOpen ?? false,
    getScrollOffset: model.getScrollOffset,
    recordScrollOffset: model.recordScrollOffset,
    cancelSearch: (tab: WorkspaceSearchTab) => {
      model.recordScrollOffset(tab, registry.get(model.resolved).tabs[tab].searchEntryOffset);
      dispatch({ type: "cancel", tab });
    },
  };
  return <WorkspaceTabsContext value={context}>{props.children}</WorkspaceTabsContext>;
}
