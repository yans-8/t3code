import { useAtomValue } from "@effect/atom-react";
import { msg } from "gt-react-native";
import { AsyncResult } from "effect/reactivity";
import { Platform } from "react-native";
import {
  NAVIGATION_TAB_LABELS,
  navigationCustomizationAvailable,
  resolveHiddenNavigationTabs,
  enabledNavigationTabs,
  overflowNavigationTabs,
  selectedNavigationTab,
  sharedSlotAbsentee,
  visibleNavigationTabs,
  type NavigationTab,
} from "./navigation-tab-order";
import type { AppSymbolName } from "../../../components/ui/AppSymbol";
import { mobilePreferencesAtom } from "../../../state/preferences";
import { PullRequestGlyph } from "../../pull-requests/pullRequestGlyphs";
import { useHostWorkspaceTabs, useWorkspaceTabs } from "./WorkspaceTabsContext";
import { resolveWorkspaceTabOrder } from "./workspace-tabs-state";
import { useAdaptiveWorkspaceLayout } from "../adaptive-workspace-context";
import { PERSONAL_SHELL } from "../../personal/personal-shell";
import { personalTabOrder } from "../../personal/personal-tabs";

export const WORKSPACE_TAB_LABELS = {
  ...NAVIGATION_TAB_LABELS,
  ...(Platform.OS === "ios"
    ? {
        threads: PERSONAL_SHELL
          ? NAVIGATION_TAB_LABELS.threads
          : msg("Chats", { $context: "navigation tab, list of chat threads" }),
        pullRequests: msg("PRs", { $context: "navigation tab, pull requests" }),
      }
    : {}),
};

export const NAVIGATION_TAB_ICONS = {
  threads: "text.bubble",
  pullRequests: PullRequestGlyph.pullRequest,
  issues: "git.issue",
  workflows: "point.3.connected.trianglepath.dotted",
  usage: "chart.bar.xaxis",
  needsYou: { ios: "tray", android: "bolt" },
  session: "square.split.2x1",
  today: "sun.max",
} as const satisfies Readonly<Record<NavigationTab, AppSymbolName>>;

export function iosNavigationTabSymbol(tab: NavigationTab): string {
  const icon = NAVIGATION_TAB_ICONS[tab];
  return typeof icon === "string" ? icon : icon.ios;
}

export function useNavigationTabOrder() {
  const preferences = useAtomValue(mobilePreferencesAtom);
  const { layout } = useAdaptiveWorkspaceLayout();
  const saved = AsyncResult.isSuccess(preferences)
    ? preferences.value.navigationTabOrder
    : undefined;
  // The personal shell's four tabs replace the upstream order and its customization.
  return PERSONAL_SHELL ? personalTabOrder(layout.usesSplitView) : resolveWorkspaceTabOrder(saved);
}

export function useHiddenNavigationTabs() {
  const preferences = useAtomValue(mobilePreferencesAtom);
  const selected = useWorkspaceTabs()?.state.selectedTab ?? "threads";
  const saved = AsyncResult.isSuccess(preferences) ? preferences.value : undefined;
  if (PERSONAL_SHELL) return [];
  return [
    ...(navigationCustomizationAvailable()
      ? resolveHiddenNavigationTabs(saved?.hiddenNavigationTabs)
      : []),
    sharedSlotAbsentee(selected, saved?.sharedSlotTab),
  ];
}

export function useEnabledNavigationTabs() {
  const order = useNavigationTabOrder();
  const hidden = useHiddenNavigationTabs();
  return PERSONAL_SHELL ? order : enabledNavigationTabs(order, hidden);
}

/** What every workspace tab bar draws: its tabs, those that overflow into Settings, the lit one. */
export function useWorkspaceTabBar(): {
  readonly visible: readonly NavigationTab[];
  readonly overflow: readonly NavigationTab[];
  readonly selected: NavigationTab | "settings";
} {
  const order = useNavigationTabOrder();
  const hidden = useHiddenNavigationTabs();
  const workspace = useHostWorkspaceTabs();
  const selectedTab = workspace?.state.selectedTab ?? "threads";
  const settingsOpen = workspace?.settingsOpen ?? false;
  if (PERSONAL_SHELL) {
    return {
      visible: order,
      overflow: [],
      selected: settingsOpen || !order.includes(selectedTab) ? "settings" : selectedTab,
    };
  }
  return {
    visible: visibleNavigationTabs(order, hidden),
    overflow: overflowNavigationTabs(order, hidden),
    selected: selectedNavigationTab(order, selectedTab, settingsOpen, hidden),
  };
}
