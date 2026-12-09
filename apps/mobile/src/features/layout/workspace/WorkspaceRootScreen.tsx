import { WorkspaceNoTabs } from "./WorkspaceNoTabs";
import { isSharedSlotTab } from "./navigation-tab-order";
import { SharedSlotTitle } from "./SharedSlotTitle";
import { WORKSPACE_TAB_LABELS, useEnabledNavigationTabs } from "./navigation-tabs";
import { WorkspaceExtraTab } from "./WorkspaceExtraTab";
import { WorkspaceSettingsList } from "../../settings/SettingsRouteScreen";
import { WorkspaceSectionToolbar, useSectionHeaderCompose } from "./WorkspaceSectionToolbar";
import { Toolbar } from "../../../components/ui/Toolbar";
import { useNavigation } from "@react-navigation/native";
import { useGT, useMessages } from "gt-react-native";
import { use } from "react";
import { View, useWindowDimensions } from "react-native";
import { SafeAreaInsetsContext, useSafeAreaInsets } from "react-native-safe-area-context";

import { CompactBrandTitle, PersonalSettingsLogo } from "../../../components/CompactBrandTitle";
import { AppText as Text } from "../../../components/ui/AppText";
import { HeaderItemsWidthContext } from "../../../native/header-items-width";
import { NativeStackScreenOptions } from "../../../native/StackHeader";
import {
  NativePrimaryColumnContext,
  NativeWorkspaceTabActivityContext,
} from "../../../native/v5-workspace-context";
import { isDuoDevice } from "../../../lib/device-type";
import { NATIVE_LIQUID_GLASS_SUPPORTED } from "../../../native/native-glass";
import {
  useDeviceType,
  useNativeColumnLayoutMetrics,
  useNativeLayoutMetrics,
} from "../../../native/native-layout-metrics";
import { HomeRouteScreen } from "../../home/HomeRouteScreen";
import { useAtomValueWhileVisible, useHomeRouteVisible } from "../../home/home-route-visibility";
import { WorkspaceConnectionTitle } from "../../home/WorkspaceConnectionTitle";
import { usesThreadsLargeTitle } from "../../home/ThreadsLargeTitle";
import { workspaceConnectionStatusPresentation } from "../../home/workspace-connection-status";
import { useActiveKeyboardHeight } from "../../keyboard/useActiveKeyboardHeight";
import { workspaceStateAtom } from "../../../state/workspace";
import { useAdaptiveWorkspaceLayout } from "../AdaptiveWorkspaceLayout";
import { PullRequestsScreen } from "../../pull-requests/PullRequestsScreen";
import { IssuesScreen } from "../../issues/IssuesScreen";
import {
  WorkspaceTabsContext,
  WorkspaceTabsProvider,
  useWorkspaceTabControls,
  useWorkspaceTabs,
} from "./WorkspaceTabsContext";
import { WorkspaceToolbar } from "./WorkspaceToolbar";
import {
  WORKSPACE_DOCK,
  WORKSPACE_PHONE_SEARCH_CLEARANCE,
  workspaceDockBottomClearance,
  workspaceUsesColumns,
} from "./workspace-tabs-state";
import { WorkspaceTabDock } from "./WorkspaceTabDock";
import {
  useCompactWorkspaceTabs,
  useSidebarWorkspaceTabs,
  useSystemWorkspaceTabBar,
} from "./useSystemWorkspaceTabBar";
import { openSettings } from "../../settings/settings-navigation";
import { withNativeGlassHeaderItem } from "../native-glass-header-items";
import { useSelectWorkspaceTab } from "./useSelectWorkspaceTab";
import { PERSONAL_SHELL } from "../../personal/personal-shell";
import { NeedsYouScreen } from "../../personal/NeedsYouScreen";
import { SessionRouteScreen } from "../../personal/session/SessionRouteScreen";

const TAB_TITLES = WORKSPACE_TAB_LABELS;

function WorkspaceRootTitle(props: {
  readonly columnWidth: number;
  readonly onOpenEnvironments: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { state, settingsOpen } = useWorkspaceTabs()!;
  const maxWidth = Math.max(0, props.columnWidth - (use(HeaderItemsWidthContext) ?? 160));
  const enabled = useEnabledNavigationTabs();
  // The Duo's Threads list draws its own large title.
  const listDrawsTitle = usesThreadsLargeTitle(useDeviceType()) && state.selectedTab === "threads";
  const tabTitle = settingsOpen
    ? gt`Settings`
    : enabled.length
      ? m(TAB_TITLES[state.selectedTab])
      : gt({ context: "screen title when every navigation tab is hidden" })`Navigation`;
  if (PERSONAL_SHELL && !settingsOpen) {
    if (listDrawsTitle) return null;
    const title = (
      <Text numberOfLines={1} className="font-t3-semibold text-base text-foreground">
        {tabTitle}
      </Text>
    );
    return (
      <View className="flex-row items-center gap-1" style={{ width: maxWidth }}>
        <PersonalSettingsLogo />
        {state.selectedTab === "needsYou" ? (
          title
        ) : (
          <WorkspaceConnectionTitle
            brand={title}
            maxWidth={Math.max(0, maxWidth - 48)}
            onPress={props.onOpenEnvironments}
          />
        )}
      </View>
    );
  }
  return (
    <View style={{ width: maxWidth, minHeight: 32, justifyContent: "center" }}>
      <WorkspaceConnectionTitle
        brand={
          !settingsOpen && isSharedSlotTab(state.selectedTab) ? (
            <SharedSlotTitle tab={state.selectedTab} />
          ) : (
            <CompactBrandTitle
              accessibilityLabel={gt`${{ product: "T3 Code" }}, ${{ title: tabTitle }}`}
              fit
            />
          )
        }
        maxWidth={maxWidth}
        onPress={props.onOpenEnvironments}
      />
    </View>
  );
}

function WorkspaceSectionConnectionTitle(props: {
  readonly columnWidth: number;
  readonly title: string;
  readonly onOpenEnvironments: () => void;
}) {
  const maxWidth = Math.max(0, props.columnWidth - (use(HeaderItemsWidthContext) ?? 160));
  return (
    <View style={{ width: maxWidth, minHeight: 32, justifyContent: "center" }}>
      <WorkspaceConnectionTitle
        brand={
          <Text numberOfLines={1} className="font-t3-semibold text-base text-foreground">
            {props.title}
          </Text>
        }
        maxWidth={maxWidth}
        onPress={props.onOpenEnvironments}
      />
    </View>
  );
}

function WorkspaceRootContent() {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const { width: windowWidth } = useWindowDimensions();
  const { layout, startNewTask } = useAdaptiveWorkspaceLayout();
  const primaryColumn = use(NativePrimaryColumnContext);
  const columnMetrics = useNativeColumnLayoutMetrics();
  const nativeMetrics = useNativeLayoutMetrics();
  const deviceType = useDeviceType();
  const systemTabBar = useSystemWorkspaceTabBar();
  const compactTabs = useCompactWorkspaceTabs();
  const enabled = useEnabledNavigationTabs();
  const sidebarTabs = useSidebarWorkspaceTabs();
  const sidebarPicker = sidebarTabs === "picker" || (deviceType === "pad" && layout.usesSplitView);
  const sidebarNavigation =
    primaryColumn !== null &&
    (layout.usesSplitView ||
      deviceType === "pad" ||
      (nativeMetrics !== null && nativeMetrics.verticalBarEdge !== "none"));
  const width = columnMetrics?.width ?? windowWidth;
  const insets = useSafeAreaInsets();
  const tabActivity = use(NativeWorkspaceTabActivityContext);
  const headerOnly = tabActivity?.headerOnly === true;
  const tabVisible = useHomeRouteVisible() && !headerOnly;
  const keyboardHeight = useActiveKeyboardHeight(tabVisible);
  const workspace = useWorkspaceTabs()!;
  const controls = useWorkspaceTabControls()!;
  const { state } = workspace;
  // Settings is a workspace tab too; its list takes the place of the selected tab's.
  const settingsOpen = workspace.settingsOpen;
  const needsSectionConnectionTitle =
    tabVisible &&
    !sidebarNavigation &&
    !settingsOpen &&
    !PERSONAL_SHELL &&
    !workspaceUsesColumns(state.selectedTab) &&
    state.selectedTab === "session";
  const workspaceState = useAtomValueWhileVisible(workspaceStateAtom, needsSectionConnectionTitle);
  const renderHeaderTitle = () => (
    <WorkspaceRootTitle
      columnWidth={width}
      onOpenEnvironments={() => openSettings(navigation, "SettingsEnvironments")}
    />
  );
  const showSectionConnectionTitle =
    needsSectionConnectionTitle &&
    workspaceConnectionStatusPresentation(workspaceState, m) !== null;
  const renderSectionConnectionTitle = () => (
    <WorkspaceSectionConnectionTitle
      columnWidth={width}
      title={m(TAB_TITLES[state.selectedTab])}
      onOpenEnvironments={() => openSettings(navigation, "SettingsEnvironments")}
    />
  );
  const tab = state.tabs[settingsOpen ? "settings" : state.selectedTab];
  const bottomClearance =
    layout.variant === "medium" && !workspaceUsesColumns(state.selectedTab)
      ? workspaceDockBottomClearance({ bottomInset: insets.bottom, keyboardHeight })
      : isDuoDevice(deviceType)
        ? // The column's safe area holds the Duo's search toolbar, but not the sidebar's own tab bar.
          Math.max(insets.bottom + (sidebarPicker ? 64 : 0), keyboardHeight) + 16
        : compactTabs || deviceType === "pad"
          ? workspaceDockBottomClearance({ bottomInset: insets.bottom, keyboardHeight })
          : Math.max(insets.bottom, keyboardHeight) +
            (systemTabBar || sidebarTabs || tab.searchMode !== "resting"
              ? sidebarPicker
                ? 80
                : 16
              : WORKSPACE_DOCK.height + WORKSPACE_DOCK.bottomGap + 16);
  const hasDockSearch =
    PERSONAL_SHELL &&
    deviceType === "phone" &&
    compactTabs &&
    !settingsOpen &&
    state.selectedTab === "threads" &&
    tab.searchMode === "resting";
  const context = {
    ...controls,
    bottomClearance: bottomClearance + (hasDockSearch ? WORKSPACE_PHONE_SEARCH_CLEARANCE : 0),
  };
  const sectionCompose = useSectionHeaderCompose();
  // Without a sidebar or a system tab bar (portrait iPad and Duo, iPhone) the personal dock has
  // no Settings tab, so Settings sits at the top of the screen instead.
  const selectTab = useSelectWorkspaceTab();
  const headerSettings = PERSONAL_SHELL && !layout.usesSplitView && !systemTabBar && !settingsOpen;
  const usageComposeButton =
    sectionCompose !== null ? (
      <Toolbar.Button
        identifier="workspace-compose"
        accessibilityLabel={sectionCompose.label}
        icon="square.and.pencil"
        onPress={sectionCompose.onPress}
        separateBackground
      />
    ) : undefined;

  return (
    <WorkspaceTabsContext value={context}>
      <View className={sidebarPicker ? "flex-1 bg-drawer" : "flex-1 bg-screen"}>
        <NativeStackScreenOptions
          optionsVersion={[
            settingsOpen,
            state.selectedTab,
            width,
            sidebarNavigation,
            enabled.length,
            showSectionConnectionTitle,
            headerSettings,
          ]}
          options={{
            title: settingsOpen
              ? gt`Settings`
              : enabled.length
                ? m(TAB_TITLES[state.selectedTab])
                : gt({ context: "screen title when every navigation tab is hidden" })`Navigation`,
            headerShown: true,
            headerTransparent: NATIVE_LIQUID_GLASS_SUPPORTED,
            headerStyle: NATIVE_LIQUID_GLASS_SUPPORTED
              ? { backgroundColor: "transparent" }
              : undefined,
            contentStyle: undefined,
            ...(enabled.length === 0
              ? { headerSearchBarOptions: undefined, unstable_headerRightItems: () => [] }
              : {}),
            unstable_headerLeftItems: () =>
              headerSettings
                ? [
                    withNativeGlassHeaderItem({
                      type: "button" as const,
                      identifier: "workspace-settings",
                      label: gt`Settings`,
                      accessibilityLabel: gt`Settings`,
                      icon: { type: "sfSymbol" as const, name: "gearshape" },
                      onPress: () => selectTab("settings"),
                    }),
                  ]
                : [],
            // Beside a detail column the tab bar names the tab and the detail header the page,
            // so the sidebar keeps the brand. Single-page personal tabs surface connection issues.
            headerTitle:
              sidebarNavigation ||
              (!settingsOpen && (PERSONAL_SHELL || workspaceUsesColumns(state.selectedTab)))
                ? renderHeaderTitle
                : showSectionConnectionTitle
                  ? renderSectionConnectionTitle
                  : undefined,
          }}
        />
        <SafeAreaInsetsContext value={compactTabs ? { ...insets, bottom: 0 } : insets}>
          {/* Usage draws its own header, and skips its body itself. */}
          {headerOnly && (settingsOpen || state.selectedTab !== "usage") ? null : settingsOpen ? (
            <WorkspaceSettingsList />
          ) : enabled.length === 0 ? (
            <WorkspaceNoTabs />
          ) : state.selectedTab === "threads" ? (
            <HomeRouteScreen />
          ) : state.selectedTab === "needsYou" ? (
            <NeedsYouScreen />
          ) : state.selectedTab === "session" ? (
            <SessionRouteScreen />
          ) : state.selectedTab === "pullRequests" ? (
            <PullRequestsScreen />
          ) : state.selectedTab === "issues" ? (
            <IssuesScreen />
          ) : (
            <WorkspaceExtraTab
              tab={state.selectedTab}
              headerTrailing={state.selectedTab === "usage" ? usageComposeButton : undefined}
            />
          )}
        </SafeAreaInsetsContext>
        {deviceType !== "pad" && deviceType !== "phone" && sidebarPicker ? (
          <WorkspaceTabDock placement="column" />
        ) : null}
        {enabled.length === 0 && !settingsOpen ? null : settingsOpen ||
          workspaceUsesColumns(state.selectedTab) ? (
          <WorkspaceToolbar sidebar={sidebarNavigation} onNewTask={startNewTask} />
        ) : (
          <WorkspaceSectionToolbar showCompose={state.selectedTab !== "usage"} />
        )}
      </View>
    </WorkspaceTabsContext>
  );
}

export function WorkspaceRootScreen() {
  const workspace = useWorkspaceTabControls();
  return workspace ? (
    <WorkspaceRootContent />
  ) : (
    <WorkspaceTabsProvider>
      <WorkspaceRootContent />
    </WorkspaceTabsProvider>
  );
}
