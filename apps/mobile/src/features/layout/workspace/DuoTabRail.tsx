import { useGT, useMessages } from "gt-react-native";
import { type ComponentRef, useEffect, useRef, useState } from "react";
import {
  type GestureResponderEvent,
  Pressable,
  Switch,
  View,
  useWindowDimensions,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText } from "../../../components/ui/AppText";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { GlassSurface } from "../../../components/ui/GlassSurface";
import * as Haptics from "../../../lib/appHaptics";
import { useNativeLayoutMetrics } from "../../../native/native-layout-metrics";
import { useAppearancePreferences } from "../../settings/appearance/AppearancePreferencesProvider";
import { usePersonalTabBadges } from "../../personal/personal-tab-badges";
import { DUO_TAB_RAIL_EDGE_INSET, DUO_TAB_RAIL_WIDTH, duoTabRailBottom } from "./duo-rail-geometry";
import { NAVIGATION_TAB_ICONS, WORKSPACE_TAB_LABELS } from "./navigation-tabs";
import type { NavigationTab } from "./navigation-tab-order";
import { useSelectWorkspaceTab } from "./useSelectWorkspaceTab";
import { QUICK_TEXT_SIZES, useSettingsQuickMenu } from "./useSettingsQuickMenu";

const ITEM = 56;
const PADDING = 4;
const WIDTH = DUO_TAB_RAIL_WIDTH;
const EDGE_INSET = DUO_TAB_RAIL_EDGE_INSET;
const SELECTED_ICONS: Partial<Record<RailTab, string>> = {
  threads: "text.bubble.fill",
  needsYou: "tray.fill",
  session: "rectangle.stack.fill",
  settings: "gearshape.fill",
};
const LONG_PRESS_MS = 450;

type RailTab = NavigationTab | "settings";

/**
 * The folded Duo's tab rail, drawn by T3 instead of iOS's vertical bar so it can click on
 * press, on every icon the finger slides over and on release, and open quick settings when
 * the gear is held.
 */
export function DuoTabRail(props: {
  readonly tabs: readonly NavigationTab[];
  readonly selected: RailTab;
  readonly edge: "left" | "right";
}) {
  const gt = useGT();
  const m = useMessages();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const { bottom: safeAreaBottom } = useSafeAreaInsets();
  const bottom = duoTabRailBottom(useNativeLayoutMetrics()?.bottomBarInset, safeAreaBottom);
  const badges = usePersonalTabBadges();
  const selectTab = useSelectWorkspaceTab();
  const quick = useSettingsQuickMenu();
  const tabs: readonly RailTab[] = [...props.tabs, "settings"];
  const count = tabs.length;
  const height = count * ITEM + PADDING * 2;
  const [previewIndex, setPreviewIndex] = useState(-1);
  const [quickOpen, setQuickOpen] = useState(false);
  const dragIndex = useRef(-1);
  const railView = useRef<ComponentRef<typeof View>>(null);
  const origin = useRef({ x: 0, y: 0, measured: false });
  const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const heldOpen = useRef(false);

  const measureOrigin = () => {
    railView.current?.measureInWindow((x, y) => {
      if (Number.isFinite(x) && Number.isFinite(y)) {
        origin.current = { x, y, measured: true };
      }
    });
  };
  // Re-measure after fold/unfold, rotation, or tab count changes so hits never drift.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps cached window coordinates aligned after screen geometry changes
  useEffect(() => {
    origin.current.measured = false;
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- the screen geometry values are the trigger: the rail moves in the window without its own layout changing
    measureOrigin();
  }, [windowWidth, windowHeight, count, bottom, props.edge]);

  const indexAt = (x: number, y: number) => {
    if (x < -12 || x > WIDTH + 12 || y < 0 || y >= height) return -1;
    return Math.min(count - 1, Math.max(0, Math.floor((y - PADDING) / ITEM)));
  };
  const clearHold = () => {
    if (holdTimer.current !== null) clearTimeout(holdTimer.current);
    holdTimer.current = null;
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears any pending long-press timer when the rail unmounts
  useEffect(
    () => () => {
      if (holdTimer.current !== null) clearTimeout(holdTimer.current);
    },
    [],
  );
  const enter = (index: number, pressed: boolean) => {
    setPreviewIndex(index);
    clearHold();
    if (index < 0) return;
    if (pressed) void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    else void Haptics.selectionAsync();
    if (tabs[index] === "settings" && !quickOpen) {
      holdTimer.current = setTimeout(() => {
        holdTimer.current = null;
        heldOpen.current = true;
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
        setPreviewIndex(-1);
        setQuickOpen(true);
      }, LONG_PRESS_MS);
    }
  };
  const release = (index: number) => {
    clearHold();
    setPreviewIndex(-1);
    if (heldOpen.current) {
      heldOpen.current = false;
      return;
    }
    const tab = tabs[index];
    if (tab === undefined) return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    if (quickOpen) {
      setQuickOpen(false);
      // The gear closes its own menu; another tab closes it and opens that tab.
      if (tab === "settings") return;
    }
    selectTab(tab);
  };

  // Page coordinates, because a touch's location is relative to whichever icon it started on.
  // Before measureInWindow settles after a fold/rotation, fall back to the rail's anchored frame.
  const pointAt = (event: GestureResponderEvent) => {
    const originX = origin.current.measured
      ? origin.current.x
      : props.edge === "left"
        ? EDGE_INSET
        : windowWidth - EDGE_INSET - WIDTH;
    const originY = origin.current.measured ? origin.current.y : windowHeight - bottom - height;
    return indexAt(event.nativeEvent.pageX - originX, event.nativeEvent.pageY - originY);
  };
  const track = (event: GestureResponderEvent, pressed: boolean) => {
    if (pressed) measureOrigin();
    const index = pointAt(event);
    if (!pressed && index === dragIndex.current) return;
    dragIndex.current = index;
    enter(index, pressed);
  };
  const finish = (index: number) => {
    dragIndex.current = -1;
    release(index);
  };

  const side = props.edge === "left" ? { left: EDGE_INSET } : { right: EDGE_INSET };
  const popoverWidth = Math.min(300, Math.max(220, windowWidth - (EDGE_INSET + WIDTH + 24)));
  return (
    <>
      {quickOpen ? (
        <Pressable
          accessibilityLabel={gt`Close quick settings`}
          className="absolute inset-0"
          style={{ backgroundColor: "rgba(0, 0, 0, 0.22)" }}
          onPress={() => setQuickOpen(false)}
        />
      ) : null}
      <View pointerEvents="box-none" className="absolute" style={{ ...side, bottom, width: WIDTH }}>
        <GlassSurface tintColor={null} chrome="none" fallbackClassName="bg-card">
          <View
            ref={railView}
            accessibilityRole="tablist"
            collapsable={false}
            style={{ width: WIDTH, height, paddingVertical: PADDING }}
            onLayout={measureOrigin}
            // Claims the touch on press-down so the first icon clicks at once, then follows the finger.
            onStartShouldSetResponder={() => true}
            onResponderTerminationRequest={() => false}
            onResponderGrant={(event) => track(event, true)}
            onResponderMove={(event) => track(event, false)}
            onResponderRelease={(event) => finish(pointAt(event))}
            onResponderTerminate={() => finish(-1)}
          >
            {tabs.map((tab, index) => {
              const selected = tab === props.selected;
              const highlighted = previewIndex < 0 ? selected : index === previewIndex;
              const badge = tab === "settings" ? undefined : badges[tab];
              const icon =
                (highlighted ? SELECTED_ICONS[tab] : undefined) ??
                (tab === "settings" ? "gearshape" : NAVIGATION_TAB_ICONS[tab]);
              return (
                <View
                  key={tab}
                  accessible
                  accessibilityRole="tab"
                  accessibilityLabel={
                    tab === "settings" ? gt`Settings` : m(WORKSPACE_TAB_LABELS[tab])
                  }
                  accessibilityState={{ selected }}
                  accessibilityValue={badge ? { text: badge } : undefined}
                  accessibilityActions={[
                    { name: "activate" },
                    ...(tab === "settings"
                      ? [{ name: "longpress", label: gt`Quick settings` }]
                      : []),
                  ]}
                  onAccessibilityAction={(event) => {
                    if (event.nativeEvent.actionName === "longpress") setQuickOpen(true);
                    else selectTab(tab);
                  }}
                  className="items-center justify-center"
                  style={{ height: ITEM }}
                >
                  <View
                    pointerEvents="none"
                    className={
                      "absolute inset-x-1 inset-y-0.5 rounded-full " +
                      (highlighted ? "bg-subtle-strong" : "")
                    }
                  />
                  <SymbolView
                    name={icon as never}
                    size={26}
                    tintColorClassName={highlighted ? "accent-primary" : "accent-foreground"}
                  />
                  {badge ? (
                    // Inside the pill's rounded ends, so the glass never clips it.
                    <View
                      className="absolute min-w-[18px] rounded-full bg-danger-foreground px-1"
                      style={{ right: 7, top: 8 }}
                    >
                      <AppText className="text-center text-[11px] leading-[16px] font-t3-semibold text-screen">
                        {badge}
                      </AppText>
                    </View>
                  ) : null}
                </View>
              );
            })}
          </View>
        </GlassSurface>
        {quickOpen ? (
          <View
            className="absolute"
            style={{
              bottom: PADDING,
              ...(props.edge === "left" ? { left: WIDTH + 8 } : { right: WIDTH + 8 }),
              width: popoverWidth,
            }}
          >
            <GlassSurface tintColor={null} fallbackClassName="bg-card" className="py-1.5">
              <AppText className="px-4 pb-1 pt-1.5 text-xs font-t3-semibold uppercase tracking-wide text-foreground-muted">
                {gt`Dictation microphone`}
              </AppText>
              <QuickRow
                icon="iphone"
                label={gt`iPhone microphone`}
                checked={quick.microphone === "builtIn"}
                onPress={() => quick.select("mic:builtIn")}
              />
              <QuickRow
                icon="airpods"
                label={gt`AirPods microphone`}
                checked={quick.microphone === "bluetooth"}
                onPress={() => quick.select("mic:bluetooth")}
              />
              <TextSizeRow />
              <View className="mx-4 my-1 border-b border-border-subtle" />
              <QuickSwitchRow
                icon="waveform.badge.mic"
                label={gt`Keep AirPods mic ready`}
                value={quick.warm}
                onToggle={() => quick.select("warm")}
              />
              <QuickRow
                icon="waveform"
                label={gt`Voice settings`}
                onPress={() => {
                  setQuickOpen(false);
                  quick.select("voice");
                }}
              />
            </GlassSurface>
          </View>
        ) : null}
      </View>
    </>
  );
}

function TextSizeRow() {
  const gt = useGT();
  const { appearance, setBaseFontSize } = useAppearancePreferences();
  return (
    <View className="flex-row items-center gap-3 px-4 py-1.5">
      <SymbolView name="textformat.size" size={17} tintColorClassName="accent-foreground" />
      <AppText className="flex-1 text-base text-foreground">{gt`Text size`}</AppText>
      <View className="flex-row items-center gap-0.5 rounded-full bg-subtle p-0.5">
        {QUICK_TEXT_SIZES.map((option) => {
          const selected = appearance.baseFontSize === option.size;
          const fontSize = option.size - 2;
          return (
            <Pressable
              key={option.size}
              accessibilityRole="radio"
              accessibilityLabel={gt`Text size` + " " + option.label}
              accessibilityState={{ checked: selected }}
              className={
                "h-10 min-w-10 items-center justify-center rounded-full px-1.5 active:opacity-60 " +
                (selected ? "bg-card" : "")
              }
              hitSlop={4}
              onPress={() => {
                void Haptics.selectionAsync();
                setBaseFontSize(option.size);
              }}
            >
              <AppText
                className={selected ? "font-t3-semibold text-foreground" : "text-foreground-muted"}
                style={{ fontSize, lineHeight: Math.round(fontSize * 1.2) }}
              >
                {option.label}
              </AppText>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

function QuickSwitchRow(props: {
  readonly icon: string;
  readonly label: string;
  readonly value: boolean;
  readonly onToggle: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityLabel={props.label}
      accessibilityState={{ checked: props.value }}
      className="min-h-11 flex-row items-center gap-3 px-4 py-1 active:opacity-60"
      onPress={() => {
        void Haptics.selectionAsync();
        props.onToggle();
      }}
    >
      <SymbolView name={props.icon as never} size={17} tintColorClassName="accent-foreground" />
      <AppText className="flex-1 text-base text-foreground">{props.label}</AppText>
      <Switch
        value={props.value}
        onValueChange={() => {
          void Haptics.selectionAsync();
          props.onToggle();
        }}
        accessible={false}
      />
    </Pressable>
  );
}

function QuickRow(props: {
  readonly icon: string;
  readonly label: string;
  readonly checked?: boolean;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole={props.checked === undefined ? "button" : "checkbox"}
      accessibilityState={props.checked === undefined ? undefined : { checked: props.checked }}
      className="min-h-11 flex-row items-center gap-3 px-4 active:opacity-60"
      onPress={() => {
        void Haptics.selectionAsync();
        props.onPress();
      }}
    >
      <SymbolView name={props.icon as never} size={17} tintColorClassName="accent-foreground" />
      <AppText className="flex-1 text-base text-foreground">{props.label}</AppText>
      {props.checked ? (
        <SymbolView name="checkmark" size={15} tintColorClassName="accent-primary" />
      ) : null}
    </Pressable>
  );
}
