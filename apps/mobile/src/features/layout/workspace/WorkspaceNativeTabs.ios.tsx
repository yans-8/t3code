import { useGT, useMessages } from "gt-react-native";
import {
  WORKSPACE_TAB_LABELS,
  iosNavigationTabSymbol,
  useEnabledNavigationTabs,
} from "./navigation-tabs";
import {
  startTransition,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from "react";
import { StyleSheet, View, type NativeSyntheticEvent } from "react-native";
import Animated, {
  Easing,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { Tabs, type TabSelectedEvent, type TabSelectionRejectedEvent } from "react-native-screens";

import { WorkspaceTabsContext, useWorkspaceTabs } from "./WorkspaceTabsContext";
import type { NavigationTab } from "./navigation-tab-order";
import {
  NATIVE_WORKSPACE_TAB_SLOTS,
  pinnedWorkspaceTabsAtom,
  workspaceTabForNativeSlot,
  workspaceUsesColumns,
} from "./workspace-tabs-state";
import {
  NativeWorkspaceTabActivityContext,
  WorkspaceColumnMetricsContext,
  WorkspaceSlotOptionsContext,
} from "../../../native/v5-workspace-context";
import type { NativeLayoutMetrics } from "../../../lib/reserved-regions";
import { useCompactWorkspaceTabs, useSystemWorkspaceTabBar } from "./useSystemWorkspaceTabBar";
import { DuoTabRail } from "./DuoTabRail";
import { isDuoDevice } from "../../../lib/device-type";
import { useControlTheme } from "../../../components/ui/useControlTheme";
import { useDeviceType, useNativeLayoutMetrics } from "../../../native/native-layout-metrics";
import { WorkspaceTabDock } from "./WorkspaceTabDock";
import { useAdaptiveWorkspaceLayout, useWorkspacePaneState } from "../AdaptiveWorkspaceLayout";
import { useSelectWorkspaceTab } from "./useSelectWorkspaceTab";
import { selectionAsync } from "../../../lib/appHaptics";

const PULL_REQUEST_ICON = require("../../../../assets/icons/pull-request.png");
const ISSUE_ICON = require("../../../../assets/icons/issue.png");

const DOCK_TRANSITION = {
  duration: 200,
  easing: Easing.out(Easing.cubic),
  reduceMotion: ReduceMotion.System,
};

function AnimatedWindowTabDock(props: { readonly visible: boolean }) {
  const progress = useSharedValue(props.visible ? 1 : 0);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- animates the floating tab dock visibility during route and sidebar transitions
  useEffect(() => {
    progress.set(withTiming(props.visible ? 1 : 0, DOCK_TRANSITION));
  }, [progress, props.visible]);
  const animatedStyle = useAnimatedStyle(() => ({
    opacity: progress.value,
    transform: [{ translateY: (1 - progress.value) * 24 }],
  }));
  return (
    <Animated.View
      pointerEvents={props.visible ? "box-none" : "none"}
      style={[StyleSheet.absoluteFill, animatedStyle]}
    >
      <WorkspaceTabDock placement="window" />
    </Animated.View>
  );
}

// Slot panes read tab state through `stateAtom` selectors, so a slot only re-renders its tree when
// its controls, its tab assignment or a revision changes, never on another tab's state.
function slotWorkspaceUnchanged(previous: SlotWorkspace, next: SlotWorkspace) {
  return (
    previous.settingsOpen === next.settingsOpen &&
    previous.bottomClearance === next.bottomClearance &&
    previous.stateAtom === next.stateAtom &&
    previous.state.selectedTab === next.state.selectedTab &&
    previous.reselectRevision === next.reselectRevision &&
    previous.searchSubmitRevision === next.searchSubmitRevision
  );
}

/** Retain each native controller tree; removing its root can leave RNS's stack empty. */
function RetainedWorkspaceTab(props: {
  readonly slot: string;
  readonly tab: NavigationTab;
  readonly active: boolean;
  /** True while a pushed detail route is open on top of the tab's root list. */
  readonly hasDetail: boolean;
  readonly routeState: unknown;
  readonly descriptors: unknown;
  readonly usesSplitView: boolean;
  /** Render a slot that hasn't been shown yet: its header, and the page it opens with. */
  readonly prewarm: boolean;
  readonly setMountedSlots: Dispatch<SetStateAction<ReadonlySet<string>>>;
  readonly setPrewarmRequests: Dispatch<SetStateAction<ReadonlyMap<string, number>>>;
  readonly children: (workspace: SlotWorkspace, headerOnly: boolean) => ReactNode;
}) {
  const workspace = useWorkspaceTabs()!;
  // Whether this slot is the visible one, read by cleanups after the switch has committed.
  const activeRef = useRef(props.active);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publishes the committed active flag to a ref that header cleanups read after the tab switch commits
  useLayoutEffect(() => {
    activeRef.current = props.active;
  }, [props.active]);
  const isActive = useMemo(() => () => activeRef.current, []);
  const [deferredActive, setDeferredActive] = useState(props.active);
  // Bound to this slot's tab, so a hidden slot keeps the page it showed while its search state
  // stays live.
  const slotAtom = useMemo(
    () => pinnedWorkspaceTabsAtom(workspace.stateAtom, props.tab),
    [workspace.stateAtom, props.tab],
  );
  const slotWorkspace: SlotWorkspace = {
    ...workspace,
    // The settings slot also shows an overflow tab, which it does without Settings open.
    settingsOpen: props.active ? workspace.settingsOpen : props.slot === "settings",
    state: { ...workspace.state, selectedTab: props.tab },
    stateAtom: slotAtom,
  };
  const [content, setContent] = useState(
    props.active
      ? {
          source: workspace,
          workspace: slotWorkspace,
          children: props.children,
          headerOnly: false,
          hasDetail: props.hasDetail,
          routeState: props.routeState,
          descriptors: props.descriptors,
          usesSplitView: props.usesSplitView,
        }
      : null,
  );
  const slotDataChanged =
    content === null ||
    content.hasDetail !== props.hasDetail ||
    content.routeState !== props.routeState ||
    content.descriptors !== props.descriptors ||
    content.usesSplitView !== props.usesSplitView ||
    !slotWorkspaceUnchanged(content.workspace, slotWorkspace);
  const stale = content === null || content.headerOnly || slotDataChanged;
  const mounted = content !== null && !content.headerOnly;
  const deferReturnSwitch =
    mounted && !props.hasDetail && !content.hasDetail && props.active !== deferredActive;
  if (props.active && !deferReturnSwitch) {
    if (!deferredActive) setDeferredActive(true);
    if (content?.headerOnly !== false || stale)
      setContent({
        source: workspace,
        workspace: slotWorkspace,
        children: props.children,
        headerOnly: false,
        hasDetail: props.hasDetail,
        routeState: props.routeState,
        descriptors: props.descriptors,
        usesSplitView: props.usesSplitView,
      });
  } else if (!props.active && !deferReturnSwitch && deferredActive) {
    setDeferredActive(false);
  }
  // A slot not shown yet prewarms once, and updates only if its assigned tab or detail state changes.
  else if (
    !props.active &&
    props.prewarm &&
    (content === null ||
      (content.headerOnly &&
        (content.workspace.state.selectedTab !== props.tab ||
          content.hasDetail !== props.hasDetail)))
  )
    setContent({
      source: workspace,
      workspace: slotWorkspace,
      children: props.children,
      headerOnly: true,
      hasDetail: props.hasDetail,
      routeState: props.routeState,
      descriptors: props.descriptors,
      usesSplitView: props.usesSplitView,
    });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- lets UIKit commit the native tab switch first before refreshing an already-mounted tab's activity and workspace context
  useEffect(() => {
    if (!deferReturnSwitch) return;
    const frame = requestAnimationFrame(() => {
      startTransition(() => {
        setDeferredActive(props.active);
        if (props.active && stale) {
          setContent({
            source: workspace,
            // oxlint-disable-next-line react/exhaustive-effect-dependencies -- slotWorkspace is rebuilt from workspace, slotAtom and the slot props each render
            workspace: slotWorkspace,
            children: props.children,
            headerOnly: false,
            hasDetail: props.hasDetail,
            routeState: props.routeState,
            descriptors: props.descriptors,
            usesSplitView: props.usesSplitView,
          });
        }
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [
    deferReturnSwitch,
    props.active,
    props.children,
    props.descriptors,
    props.hasDetail,
    props.routeState,
    props.usesSplitView,
    stale,
    workspace,
    slotAtom,
  ]);
  const activity = useMemo(
    () => ({
      active: deferredActive,
      isActive,
      headerOnly: content?.headerOnly === true,
    }),
    [deferredActive, isActive, content?.headerOnly],
  );
  const [optionsByRoute, setOptionsByRoute] = useState<ReadonlyMap<string, object>>(new Map());
  // Stable, so writers and the cleanups that depend on them don't re-run on every write.
  const setRouteOptions = useMemo(
    () => (routeKey: string, options: object) =>
      setOptionsByRoute((current) =>
        new Map(current).set(routeKey, { ...current.get(routeKey), ...options }),
      ),
    [],
  );
  const slotOptions = useMemo(
    () => ({ byRoute: optionsByRoute, set: setRouteOptions }),
    [optionsByRoute, setRouteOptions],
  );
  const headerOnly = content?.headerOnly === true;
  const { slot, setMountedSlots, setPrewarmRequests } = props;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reports the slot's mount to the host, which uncovers the tab then
  useEffect(() => {
    if (!mounted) return;
    // Each header write commits in the render after it; the slot is ready once a frame passes
    // without one, which is when its native header and content are in place.
    const frame = requestAnimationFrame(() =>
      setMountedSlots((current) => (current.has(slot) ? current : new Set(current).add(slot))),
    );
    return () => cancelAnimationFrame(frame);
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- each header write re-arms the frame
  }, [mounted, optionsByRoute, slot, setMountedSlots]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a replacement slot (e.g. a re-enabled fourth tab) must report its own mount
  useEffect(
    () => () =>
      setMountedSlots((current) => {
        if (!current.has(slot)) return current;
        const next = new Set(current);
        next.delete(slot);
        return next;
      }),
    [slot, setMountedSlots],
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks UIKit to prewarm a hidden header after each write, since bar items it rebuilds fade in on their own first entry
  useEffect(() => {
    if (!headerOnly || optionsByRoute.size === 0) return;
    const frame = requestAnimationFrame(() =>
      setPrewarmRequests((current) => new Map(current).set(slot, (current.get(slot) ?? 0) + 1)),
    );
    return () => cancelAnimationFrame(frame);
  }, [headerOnly, optionsByRoute, slot, setPrewarmRequests]);
  // Built apart from the providers: a header option write re-renders their readers, not the tab.
  const body = useMemo(
    () => (content ? content.children(content.workspace, content.headerOnly) : null),
    [content],
  );
  return content ? (
    <NativeWorkspaceTabActivityContext value={activity}>
      <WorkspaceSlotOptionsContext value={slotOptions}>
        <WorkspaceTabsContext value={content.workspace}>{body}</WorkspaceTabsContext>
      </WorkspaceSlotOptionsContext>
    </NativeWorkspaceTabActivityContext>
  ) : null;
}

type SlotWorkspace = NonNullable<ReturnType<typeof useWorkspaceTabs>>;

export function WorkspaceNativeTabs(props: {
  /** Renders a slot's tree for its own tab, which can lay out differently from the shown one. */
  readonly children: (workspace: SlotWorkspace, headerOnly: boolean) => ReactNode;
  readonly hidden: boolean;
  /** True while a pushed detail route is open on top of the tab's root list. */
  readonly hasDetail?: boolean;
  readonly routeState?: unknown;
  readonly descriptors?: unknown;
  /** The sidebar column draws the tabs itself, so they leave with it. */
  readonly tabsInSidebarColumn?: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const workspace = useWorkspaceTabs()!;
  const order = useEnabledNavigationTabs();
  const primaryTabs = order.slice(0, 4);
  const overflow = order[4];
  const selectTab = useSelectWorkspaceTab();
  const systemTabBar = useSystemWorkspaceTabBar();
  const deviceType = useDeviceType();
  const verticalBarEdge = useNativeLayoutMetrics()?.verticalBarEdge ?? "none";
  // iOS's vertical bar gives no press, slide or long-press hooks, so the Duo draws its own rail.
  const duoRail = systemTabBar && isDuoDevice(deviceType) && verticalBarEdge !== "none";
  const compactTabs = useCompactWorkspaceTabs();
  const { layout } = useAdaptiveWorkspaceLayout();
  const { panes } = useWorkspacePaneState();
  // The tabs belong to the sidebar; over a page with the sidebar hidden they'd cover the composer.
  const hiddenWithSidebar =
    deviceType === "pad" &&
    layout.usesSplitView &&
    workspaceUsesColumns(workspace.state.selectedTab, workspace.settingsOpen) &&
    !panes.primarySidebarVisible;
  const { colors } = useControlTheme();
  const selectedTab = workspace.state.selectedTab;
  const selectedSlot = workspace.settingsOpen ? -1 : primaryTabs.indexOf(selectedTab);
  const selectedScreenKey =
    selectedSlot === -1 ? "settings" : NATIVE_WORKSPACE_TAB_SLOTS[selectedSlot]!;
  // Keep navStateRequest.baseProvenance stable while selectedScreenKey is unchanged so native's
  // confirmation provenance bump does not trigger a redundant request/rejection round-trip.
  const [navSync, setNavSync] = useState({
    selectedScreenKey,
    baseProvenance: 0,
    latestProvenance: 0,
  });
  if (navSync.selectedScreenKey !== selectedScreenKey) {
    setNavSync({
      selectedScreenKey,
      baseProvenance: navSync.latestProvenance,
      latestProvenance: navSync.latestProvenance,
    });
  }
  // A slot renders its body the first time it's selected. Until it has, UIKit keeps the last
  // tab's snapshot over it, so the switch never shows a half-built tab.
  const [mountedSlots, setMountedSlots] = useState<ReadonlySet<string>>(() => new Set());
  // Once the first tab is up, the others mount their headers for UIKit to put in the window
  // once: iOS 26 fades bar items in the first time they enter it, which a first visit would show.
  const [prewarm, setPrewarm] = useState(false);
  const [columnMetrics, setColumnMetrics] = useState<ReadonlyMap<string, NativeLayoutMetrics>>(
    () => new Map(),
  );
  const publishColumnMetrics = useMemo(
    () => (column: string, metrics: NativeLayoutMetrics) =>
      setColumnMetrics((current) =>
        JSON.stringify(current.get(column)) === JSON.stringify(metrics)
          ? current
          : new Map(current).set(column, metrics),
      ),
    [],
  );
  const sharedColumnMetrics = useMemo(
    () => ({
      byColumn: columnMetrics,
      publish: publishColumnMetrics,
    }),
    [columnMetrics, publishColumnMetrics],
  );
  const [prewarmRequests, setPrewarmRequests] = useState<ReadonlyMap<string, number>>(
    () => new Map(),
  );
  const prewarmReady = mountedSlots.size > 0;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- waits for the JS thread to go idle after the first tab mounts
  useEffect(() => {
    if (!prewarmReady || prewarm) return;
    const handle = requestIdleCallback(() => setPrewarm(true), { timeout: 2_000 });
    return () => cancelIdleCallback(handle);
  }, [prewarmReady, prewarm]);
  const request = {
    selectedScreenKey: navSync.selectedScreenKey,
    baseProvenance: navSync.baseProvenance,
  };
  return (
    <View style={{ flex: 1 }}>
      <WorkspaceColumnMetricsContext value={sharedColumnMetrics}>
        <Tabs.Host
          navStateRequest={request}
          tabBarHidden={props.hidden || !systemTabBar || duoRail}
          ios={{
            tabBarControllerMode: "tabBar",
            tabBarMinimizeBehavior: "never",
            tabBarTintColor: colors["--color-primary"],
          }}
          onTabSelectionRejected={({
            nativeEvent,
          }: NativeSyntheticEvent<TabSelectionRejectedEvent>) => {
            setNavSync((current) =>
              nativeEvent.selectedScreenKey === current.selectedScreenKey
                ? current.latestProvenance === nativeEvent.provenance
                  ? current
                  : { ...current, latestProvenance: nativeEvent.provenance }
                : {
                    ...current,
                    baseProvenance: nativeEvent.provenance,
                    latestProvenance: nativeEvent.provenance,
                  },
            );
          }}
          onTabSelected={({ nativeEvent }: NativeSyntheticEvent<TabSelectedEvent>) => {
            startTransition(() => {
              setNavSync((current) =>
                current.latestProvenance === nativeEvent.provenance
                  ? current
                  : { ...current, latestProvenance: nativeEvent.provenance },
              );
            });
            if (nativeEvent.actionOrigin === "programmaticJs") return;
            void selectionAsync();
            const tab = workspaceTabForNativeSlot(primaryTabs, nativeEvent.selectedScreenKey);
            if (tab) selectTab(tab);
          }}
        >
          {NATIVE_WORKSPACE_TAB_SLOTS.map((slot, index) => {
            const settings = slot === "settings";
            const tab = settings ? (overflow ?? primaryTabs[0] ?? selectedTab) : primaryTabs[index];
            if (!tab) return null;
            return (
              <Tabs.Screen
                // Stable slot controllers keep UIKit's stacks attached when a section moves into Settings.
                key={slot}
                screenKey={slot}
                title=""
                tabBarItemAccessibilityLabel={
                  settings ? gt`Settings` : m(WORKSPACE_TAB_LABELS[tab])
                }
                ios={{
                  prewarmRequest: prewarmRequests.get(slot) ?? 0,
                  contentReady: mountedSlots.has(slot),
                  icon: settings
                    ? { type: "sfSymbol", name: "gearshape" }
                    : tab === "pullRequests"
                      ? {
                          type: "imageSource",
                          imageSource: PULL_REQUEST_ICON,
                          renderingMode: "template",
                        }
                      : tab === "issues"
                        ? {
                            type: "imageSource",
                            imageSource: ISSUE_ICON,
                            renderingMode: "template",
                          }
                        : {
                            type: "sfSymbol",
                            name: iosNavigationTabSymbol(tab) as never,
                          },
                  selectedIcon: settings
                    ? { type: "sfSymbol", name: "gearshape.fill" }
                    : tab === "threads"
                      ? { type: "sfSymbol", name: "text.bubble.fill" }
                      : tab === "needsYou"
                        ? { type: "sfSymbol", name: "tray.fill" }
                        : tab === "session"
                          ? { type: "sfSymbol", name: "square.split.2x1.fill" }
                          : undefined,
                  overrideScrollViewContentInsetAdjustmentBehavior: false,
                }}
              >
                <RetainedWorkspaceTab
                  slot={slot}
                  tab={tab}
                  hasDetail={props.hasDetail === true}
                  routeState={props.routeState}
                  descriptors={props.descriptors}
                  usesSplitView={layout.usesSplitView}
                  prewarm={prewarm}
                  setMountedSlots={setMountedSlots}
                  setPrewarmRequests={setPrewarmRequests}
                  active={settings ? selectedSlot === -1 : selectedSlot === index}
                >
                  {props.children}
                </RetainedWorkspaceTab>
              </Tabs.Screen>
            );
          })}
        </Tabs.Host>
      </WorkspaceColumnMetricsContext>
      {duoRail && !props.hidden ? (
        <DuoTabRail
          tabs={primaryTabs}
          selected={workspace.settingsOpen ? "settings" : selectedTab}
          edge={verticalBarEdge === "left" ? "left" : "right"}
        />
      ) : null}
      {(deviceType === "pad" ||
        compactTabs ||
        (layout.variant === "medium" &&
          !workspaceUsesColumns(selectedTab, workspace.settingsOpen))) &&
      !props.tabsInSidebarColumn ? (
        <AnimatedWindowTabDock visible={!props.hidden && !hiddenWithSidebar} />
      ) : null}
    </View>
  );
}
