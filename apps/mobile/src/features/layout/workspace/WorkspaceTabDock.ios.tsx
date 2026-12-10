import { requireNativeView } from "expo";
import { useState } from "react";
import {
  Pressable,
  View,
  useWindowDimensions,
  type NativeSyntheticEvent,
  type ViewProps,
} from "react-native";
import { GestureDetector, usePanGesture } from "react-native-gesture-handler";
import { useSharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { selectionAsync } from "../../../lib/appHaptics";
import { useControlTheme } from "../../../components/ui/useControlTheme";
import { nativeSidebarColumnWidth } from "../../../lib/layout";
import { useDeviceType } from "../../../native/native-layout-metrics";
import { NAVIGATION_TAB_ICONS, WORKSPACE_TAB_LABELS, useWorkspaceTabBar } from "./navigation-tabs";
import { useGT, useMessages } from "gt-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppText } from "../../../components/ui/AppText";
import { GlassSurface } from "../../../components/ui/GlassSurface";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { Menu } from "../../../components/ui/Menu";
import type { MenuAction } from "@react-native-menu/menu";
import type { NavigationTab } from "./navigation-tab-order";
import { PERSONAL_SHELL } from "../../personal/personal-shell";
import { usePersonalTabBadges } from "../../personal/personal-tab-badges";
import { useSelectWorkspaceTab } from "./useSelectWorkspaceTab";
import { useFloatingWorkspaceTabs } from "./useSystemWorkspaceTabBar";
import { useWorkspaceCompose } from "./useWorkspaceCompose";
import { useWorkspaceTabs } from "./WorkspaceTabsContext";
import { useSettingsQuickMenu } from "./useSettingsQuickMenu";
import { useAdaptiveWorkspaceLayout } from "../adaptive-workspace-context";

const NativeSidebarTabBar = requireNativeView<
  ViewProps & {
    tabs: readonly string[];
    selectedTab: string;
    /** Badge text by tab, such as the Needs you count; tabs without one show none. */
    badges: Readonly<Record<string, string>>;
    selectedColor: string;
    appearance: string;
    showsCompose: boolean;
    composeLabel: string;
    compact?: boolean;
    onSelectionChange: (event: NativeSyntheticEvent<{ tab: string }>) => void;
    onCompose: () => void;
    composeMenu: string;
    onComposeMenuAction: (event: NativeSyntheticEvent<{ id: string }>) => void;
    settingsMenu: string;
    onSettingsMenuAction: (event: NativeSyntheticEvent<{ id: string }>) => void;
  }
>("T3NativeControls", "SidebarTabBar");

const PHONE_DOCK_HEIGHT = 56;
const PHONE_TAB_PADDING = 4;

/**
 * The workspace tab bar wherever it's drawn. A sidebar column hosts it so it slides with the
 * column; over a page the window hosts it at the column's width, so both draw the same bar.
 */
export function WorkspaceTabDock(props: { readonly placement: "column" | "window" }) {
  const { layout } = useAdaptiveWorkspaceLayout();
  const deviceType = useDeviceType();
  const { width: windowWidth } = useWindowDimensions();
  const tabBar = useWorkspaceTabBar();
  const tabs = PERSONAL_SHELL ? [...tabBar.visible] : [...tabBar.visible, "settings" as const];
  const badges = usePersonalTabBadges();
  const selectTab = useSelectWorkspaceTab();
  const { colors, colorScheme } = useControlTheme();
  const compose = useWorkspaceCompose();
  const workspace = useWorkspaceTabs();
  const compact = useFloatingWorkspaceTabs();
  // iPad split view keeps compose in its sidebar, beside the tabs. The unfolded Duo keeps the
  // fork's compose (with its start menu) in the detail column's bar instead.
  const sidebarCompose = deviceType === "pad" && layout.usesSplitView;
  const onCompose = compact || sidebarCompose ? compose?.onPress : undefined;
  const start = onCompose ? compose?.start : null;
  const quickSettings = useSettingsQuickMenu();
  if (PERSONAL_SHELL && deviceType === "phone" && props.placement === "window") {
    const showSearch =
      workspace !== null &&
      !workspace.settingsOpen &&
      tabBar.selected === "threads" &&
      workspace.state.tabs.threads.searchMode === "resting";
    const openSearch = () => {
      workspace?.dispatch({
        type: "scroll",
        tab: "threads",
        offset: workspace.getScrollOffset("threads"),
      });
      workspace?.dispatch({ type: "search", tab: "threads" });
    };
    return (
      <PersonalPhoneDock
        tabs={tabBar.visible}
        selected={tabBar.selected}
        badges={badges}
        onSelect={selectTab}
        onCompose={onCompose}
        startActions={start?.actions}
        onStartAction={start?.select}
        onSearch={showSearch ? openSearch : undefined}
      />
    );
  }
  const width =
    props.placement === "column"
      ? undefined
      : deviceType === "pad" && compact
        ? Math.min(280, windowWidth)
        : layout.usesSplitView
          ? nativeSidebarColumnWidth(layout)
          : windowWidth;
  // UIKit loses accessible names when updating nil-titled items in place.
  const tabBarKey = tabs.join(":");
  return (
    <View
      pointerEvents="box-none"
      style={{
        position: "absolute",
        left: 0,
        bottom: 0,
        height: 128,
        ...(width === undefined ? { right: 0 } : { width }),
      }}
    >
      <NativeSidebarTabBar
        key={tabBarKey}
        tabs={tabs}
        selectedTab={tabBar.selected}
        badges={badges}
        selectedColor={colors["--color-primary"]}
        appearance={colorScheme}
        showsCompose={onCompose !== undefined}
        composeLabel={compose?.label ?? ""}
        compact={compact}
        onCompose={() => onCompose?.()}
        composeMenu={JSON.stringify(start?.actions ?? [])}
        onComposeMenuAction={({ nativeEvent }) => start?.select(nativeEvent.id)}
        settingsMenu={quickSettings.menu}
        onSettingsMenuAction={({ nativeEvent }) => quickSettings.select(nativeEvent.id)}
        onSelectionChange={({ nativeEvent }) => {
          const tab = tabs.find((candidate) => candidate === nativeEvent.tab);
          if (tab) selectTab(tab);
        }}
        // Keep the host stable while UIKit updates the bars' intrinsic size and safe area together.
        style={{
          position: "absolute",
          bottom: 0,
          left: compact ? 12 : 0,
          maxWidth: layout.variant === "medium" && !sidebarCompose ? 280 : undefined,
          right: compact ? 12 : sidebarCompose && !onCompose ? 74 : 0,
          height: 128,
        }}
      />
    </View>
  );
}

function PersonalPhoneDock(props: {
  readonly tabs: readonly NavigationTab[];
  readonly selected: NavigationTab | "settings";
  readonly badges: Readonly<Record<string, string>>;
  readonly onSelect: (tab: NavigationTab) => void;
  readonly onCompose?: (() => void) | undefined;
  readonly startActions?: MenuAction[];
  readonly onStartAction?: (id: string) => void;
  readonly onSearch?: (() => void) | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const { bottom } = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const composeWidth = 52;
  const fullWidth = Math.min(352, width - 24);
  const tabWidth = fullWidth - composeWidth;
  const { tabs, onSelect } = props;
  const tabCount = tabs.length;
  const [previewIndex, setPreviewIndex] = useState(-1);
  const dragIndex = useSharedValue(-1);
  const lastTick = useSharedValue(0);
  const tabIndexAt = (x: number, y: number) => {
    "worklet";
    if (x < 0 || x >= tabWidth || y < 0 || y >= PHONE_DOCK_HEIGHT) return -1;
    const slotWidth = (tabWidth - PHONE_TAB_PADDING * 2) / tabCount;
    return Math.min(tabCount - 1, Math.max(0, Math.floor((x - PHONE_TAB_PADDING) / slotWidth)));
  };
  const updatePreview = ({ x, y }: { x: number; y: number }) => {
    "worklet";
    const index = tabIndexAt(x, y);
    if (index === dragIndex.get()) return;
    dragIndex.set(index);
    scheduleOnRN(setPreviewIndex, index);
    const now = Date.now();
    if (index >= 0 && now - lastTick.get() >= 75) {
      lastTick.set(now);
      scheduleOnRN(selectionAsync);
    }
  };
  const finishDrag = (index: number) => {
    setPreviewIndex(-1);
    const tab = tabs[index];
    if (tab !== undefined) onSelect(tab);
  };
  const drag = usePanGesture({
    enabled: tabCount > 1,
    maxPointers: 1,
    activeOffsetX: [-8, 8],
    failOffsetY: [-12, 12],
    onActivate: (event) => {
      "worklet";
      lastTick.set(Date.now());
      updatePreview(event);
    },
    onUpdate: updatePreview,
    onDeactivate: (event) => {
      "worklet";
      dragIndex.set(-1);
      scheduleOnRN(finishDrag, event.canceled ? -1 : tabIndexAt(event.x, event.y));
    },
  });
  return (
    <View
      pointerEvents="box-none"
      className="absolute inset-x-0 items-center"
      style={{ bottom: bottom + 6 }}
    >
      <View pointerEvents="box-none" className="gap-2" style={{ width: fullWidth }}>
        {props.onSearch ? (
          <View className="self-end">
            <GlassSurface tintColor={null} chrome="none" fallbackClassName="bg-card">
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt`Search threads`}
                onPress={props.onSearch}
                className="size-11 items-center justify-center active:opacity-70"
              >
                <SymbolView
                  name="magnifyingglass"
                  size={20}
                  tintColorClassName="accent-foreground"
                />
              </Pressable>
            </GlassSurface>
          </View>
        ) : null}
        <GlassSurface
          tintColor={null}
          chrome="none"
          fallbackClassName="bg-card"
          className="flex-row items-center self-start"
        >
          <GestureDetector gesture={drag}>
            <View
              accessibilityRole="tablist"
              collapsable={false}
              className="flex-row items-stretch py-0.5"
              style={{
                width: tabWidth,
                height: PHONE_DOCK_HEIGHT,
                paddingHorizontal: PHONE_TAB_PADDING,
              }}
            >
              {tabs.map((tab, index) => {
                const selected = tab === props.selected;
                const highlighted = previewIndex < 0 ? selected : index === previewIndex;
                const badge = props.badges[tab];
                return (
                  <Pressable
                    key={tab}
                    accessibilityRole="tab"
                    accessibilityLabel={m(WORKSPACE_TAB_LABELS[tab])}
                    accessibilityState={{ selected }}
                    accessibilityValue={badge ? { text: badge } : undefined}
                    className="min-w-0 flex-1 items-center justify-center"
                    onPress={() => {
                      void selectionAsync();
                      onSelect(tab);
                    }}
                  >
                    <View
                      pointerEvents="none"
                      className={
                        "absolute inset-y-0 inset-x-0.5 rounded-full " +
                        (highlighted ? "bg-subtle-strong" : "")
                      }
                    />
                    <SymbolView
                      name={NAVIGATION_TAB_ICONS[tab]}
                      size={22}
                      tintColorClassName={highlighted ? "accent-primary" : "accent-foreground"}
                    />
                    {badge ? (
                      <View className="absolute right-1 top-0 min-w-5 rounded-full bg-danger-foreground px-1">
                        <AppText className="text-center text-xs font-t3-semibold text-screen">
                          {badge}
                        </AppText>
                      </View>
                    ) : null}
                  </Pressable>
                );
              })}
            </View>
          </GestureDetector>
          {props.onCompose ? (
            <Menu
              actions={props.startActions ?? []}
              shouldOpenOnLongPress
              onPressAction={({ nativeEvent }) => props.onStartAction?.(nativeEvent.event)}
            >
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt`New chat`}
                className="items-center justify-center active:opacity-70"
                style={{ width: composeWidth, height: PHONE_DOCK_HEIGHT }}
                onPress={props.onCompose}
              >
                <View pointerEvents="none" className="absolute left-0 h-5 w-px bg-border" />
                <SymbolView
                  name="square.and.pencil"
                  size={22}
                  tintColorClassName="accent-foreground"
                />
              </Pressable>
            </Menu>
          ) : null}
        </GlassSurface>
      </View>
    </View>
  );
}
