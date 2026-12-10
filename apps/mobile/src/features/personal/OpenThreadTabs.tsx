import { useAtomValue } from "@effect/atom-react";
import { parseScopedThreadKey } from "@t3tools/client-runtime/environment";
import { enabledEnvironmentIds } from "@t3tools/client-runtime/state/connections";
import {
  closeThreadTab,
  neighborThreadTab,
  parseStoredThreadTabs,
  pruneOpenThreadTabs,
  resolveThreadTabSwipe,
} from "@t3tools/client-runtime/personal/open-thread-tabs";
import { resolveThreadTitleText } from "@t3tools/shared/threadTitleIcon";
import { HeaderHeightContext } from "@react-navigation/elements";
import { StackActions } from "@react-navigation/native";
import { AsyncResult, Atom } from "effect/reactivity";
import * as Haptics from "../../lib/appHaptics";
import { useGT } from "gt-react-native";
import { use, useEffect, useRef, useState, type ReactNode } from "react";
import { Pressable, ScrollView, type ScrollViewInstance, View } from "react-native";
import { GestureDetector, usePanGesture } from "react-native-gesture-handler";
import { useReducedMotion } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { useBarInset } from "../../components/ui/useBarInset";
import { environmentCatalog } from "../../connection/catalog";
import { cn } from "../../lib/cn";
import { isDuoDevice } from "../../lib/device-type";
import { rootNavigationRef } from "../../lib/rootNavigation";
import { useDeviceType } from "../../native/native-layout-metrics";
import { NativeScrollEdgeEffectsContext } from "../../native/NativeScrollViewMarker";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { environmentShell } from "../../state/shell";
import { environmentThreadShells } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { openThreadDetail, useNeedsYouKeys, useOpenThreadKey } from "./needs-you-state";
import { PERSONAL_SHELL } from "./personal-shell";
import { useShortTypingViewport } from "../threads/useShortTypingViewport";
import { threadTabLabel, threadTabWordCount } from "./thread-tab-label";

/** Compact row of horizontally scrollable thread chips under the thread title bar. */
const STRIP_HEIGHT = 44;
const TAB_HEIGHT = 30;
const TAB_GAP = 6;
const STRIP_PADDING = 12;
const MAX_TAB_WIDTH = 200;
const CLOSE_WIDTH = 32;
// The strip's opaque mask already hides scrolled text, so UIKit's edge effect would only add a rule.
const MASKED_SCROLL_EDGE_EFFECTS = {
  top: "hidden",
  bottom: "hidden",
  left: "hidden",
  right: "hidden",
} as const;
const CLOSE_LONG_PRESS_MS = 500;
/** Leave the left screen edge free for UIKit's interactive swipe-back gesture. */
const BACK_EDGE_GUARD_PX = 24;

const NO_TABS: ReadonlyArray<string> = [];

const openThreadTabsAtom = Atom.make((get) => {
  const preferences = get(mobilePreferencesAtom);
  const stored = AsyncResult.isSuccess(preferences)
    ? parseStoredThreadTabs(preferences.value.openThreadTabs)
    : NO_TABS;
  const inactiveKeys = new Set<string>();
  const tabs: Array<{ key: string; title: string }> = [];
  if (!PERSONAL_SHELL || stored.length === 0) return { tabs, stored, inactiveKeys };
  const enabled = new Set(enabledEnvironmentIds(get(environmentCatalog.catalogValueAtom)));
  const hidden = get(environmentThreadShells.hiddenThreadKeysAtom);
  for (const key of stored) {
    const ref = parseScopedThreadKey(key);
    if (ref === null || !enabled.has(ref.environmentId)) continue;
    const shell = get(environmentThreadShells.quietThreadShellAtom(ref));
    // A shell can omit offline hosts and older settled threads. Only positive removal evidence
    // can invalidate a stored tab.
    const removed =
      shell === null &&
      get(environmentShell.stateValueAtom(ref.environmentId)).removedAt.has(ref.threadId);
    if (
      removed ||
      (shell !== null && (shell.archivedAt !== null || shell.source.deletedAt !== null))
    ) {
      inactiveKeys.add(key);
    } else if (shell !== null && !hidden.has(key)) {
      tabs.push({ key, title: resolveThreadTitleText(shell.title, shell.source) });
    }
  }
  return { tabs, stored, inactiveKeys };
}).pipe(Atom.withLabel("mobile-open-thread-tabs"));

/**
 * The open thread's content with browser-style tabs of recently opened threads pinned under the
 * thread's title bar: up to 8, newest left, a gold dot on those that need the user. Tap to jump,
 * tap × on the active tab or long-press an inactive tab to close, swipe sideways for the neighbor.
 */
export function OpenThreadTabsFrame(props: {
  readonly threadKey: string | null;
  readonly children: ReactNode;
}) {
  const barInset = useBarInset();
  const openKey = useOpenThreadKey();
  const { tabs, stored, inactiveKeys } = useAtomValue(openThreadTabsAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences, { reportFailure: false });
  const lastPrunedRef = useRef<string | null>(null);
  // Typing on a short screen gives the strip's height back to the conversation.
  const shortTyping = useShortTypingViewport();
  const duo = isDuoDevice(useDeviceType());
  const outerEdgeEffects = use(NativeScrollEdgeEffectsContext);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- prunes archived/deleted thread keys from persisted preferences so zombies never eat the 8-tab cap
  useEffect(() => {
    if (inactiveKeys.size === 0) {
      lastPrunedRef.current = null;
      return;
    }
    const signature = JSON.stringify([...inactiveKeys]);
    if (lastPrunedRef.current === signature) return;
    lastPrunedRef.current = signature;
    void savePreferences({
      transform: (current) => ({
        openThreadTabs: pruneOpenThreadTabs(
          parseStoredThreadTabs(current.openThreadTabs ?? stored),
          inactiveKeys,
        ),
      }),
    });
  }, [inactiveKeys, savePreferences, stored]);

  if (!PERSONAL_SHELL) return props.children;
  const shown =
    props.threadKey !== null && props.threadKey === openKey && tabs.length >= 2 && !shortTyping;
  return (
    // Always the same tree, so the strip appearing never remounts the thread screen.
    <HeaderHeightContext value={barInset + (shown ? STRIP_HEIGHT : 0)}>
      <NativeScrollEdgeEffectsContext
        value={shown && duo ? MASKED_SCROLL_EDGE_EFFECTS : outerEdgeEffects}
      >
        {props.children}
      </NativeScrollEdgeEffectsContext>
      {shown && props.threadKey !== null ? (
        <>
          {/* Mask behind the transparent iOS 26 nav bar so scrolled text cannot peek above the strip. */}
          <View
            pointerEvents="none"
            className="absolute inset-x-0 top-0 bg-screen"
            style={{ height: barInset }}
          />
          <View
            className="absolute inset-x-0 bg-screen"
            style={{ top: barInset, height: STRIP_HEIGHT }}
          >
            <OpenThreadTabStrip activeKey={props.threadKey} divider={!duo} />
          </View>
        </>
      ) : null}
    </HeaderHeightContext>
  );
}

/** The thread screen frame that adds the tabs; see `ThreadScreenHost`. */
export function openThreadTabsFrame(
  thread: { readonly environmentId: string; readonly id: string } | null,
  content: ReactNode,
): ReactNode {
  return (
    <OpenThreadTabsFrame
      threadKey={thread === null ? null : `${thread.environmentId}:${thread.id}`}
    >
      {content}
    </OpenThreadTabsFrame>
  );
}

function OpenThreadTabStrip(props: { readonly activeKey: string; readonly divider: boolean }) {
  const gt = useGT();
  const { tabs, stored } = useAtomValue(openThreadTabsAtom);
  const needsYou = useNeedsYouKeys();
  const reducedMotion = useReducedMotion();
  const savePreferences = useAtomCommand(saveMobilePreferences, { reportFailure: false });
  const scrollRef = useRef<ScrollViewInstance>(null);
  const tabOffsets = useRef(new Map<string, number>());
  const keys = tabs.map((tab) => tab.key);
  const [stripWidth, setStripWidth] = useState(0);
  const wordCount = threadTabWordCount(stripWidth);

  const open = (key: string | null) => {
    const ref = key === null ? null : parseScopedThreadKey(key);
    if (ref !== null) {
      openThreadDetail(ref);
      return;
    }
    if (!rootNavigationRef.isReady()) return;
    rootNavigationRef.dispatch({
      ...StackActions.popToTop(),
      target: rootNavigationRef.getRootState()?.key,
    });
  };
  const close = (key: string) => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    const result = closeThreadTab(keys, key, props.activeKey);
    void savePreferences({
      transform: (current) => ({
        openThreadTabs: parseStoredThreadTabs(current.openThreadTabs ?? stored).filter(
          (tab) => tab !== key,
        ),
      }),
    });
    if (key === props.activeKey) open(result.next);
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the active tab pill scrolled into view when switching via Next or swipe
  useEffect(() => {
    const offset = tabOffsets.current.get(props.activeKey);
    if (offset === undefined) return;
    scrollRef.current?.scrollTo({ x: Math.max(0, offset - 16), animated: !reducedMotion });
  }, [props.activeKey, reducedMotion]);

  const swipeNeighbor = (dx: number, dy: number) => {
    const direction = resolveThreadTabSwipe(dx, dy);
    if (direction === null) return;
    const neighbor = neighborThreadTab(keys, props.activeKey, direction);
    if (neighbor !== null) {
      void Haptics.selectionAsync();
      open(neighbor);
    }
  };

  const [contentWidth, setContentWidth] = useState(0);
  const scrollable = stripWidth > 0 && contentWidth > stripWidth + 1;

  const pan = usePanGesture({
    // Only claim horizontal swipes for neighbor-tab switching when the strip fits without scrolling,
    // so horizontal tab scrolling never fights neighbor-tab swipes.
    enabled: !scrollable,
    activeOffsetX: [-20, 20],
    failOffsetY: [-12, 12],
    onDeactivate: (event) => {
      "worklet";
      if (event.canceled) return;
      if (event.absoluteX - event.translationX <= BACK_EDGE_GUARD_PX && event.translationX > 0) {
        return;
      }
      scheduleOnRN(swipeNeighbor, event.translationX, event.translationY);
    },
  });

  return (
    <GestureDetector gesture={pan}>
      <View
        accessibilityRole="tablist"
        accessibilityLabel={gt`Open threads`}
        className="flex-1 justify-center"
      >
        <ScrollView
          ref={scrollRef}
          horizontal
          scrollEnabled={scrollable}
          showsHorizontalScrollIndicator={false}
          onLayout={(event) => setStripWidth(event.nativeEvent.layout.width)}
          onContentSizeChange={(width) => setContentWidth(width)}
          contentContainerStyle={{
            alignItems: "center",
            gap: TAB_GAP,
            paddingHorizontal: STRIP_PADDING,
          }}
        >
          {tabs.map((tab) => {
            const active = tab.key === props.activeKey;
            const waiting = needsYou.has(tab.key);
            return (
              <View
                key={tab.key}
                onLayout={(event) => {
                  const { x } = event.nativeEvent.layout;
                  tabOffsets.current.set(tab.key, x);
                  if (active)
                    scrollRef.current?.scrollTo({ x: Math.max(0, x - 16), animated: false });
                }}
                className="flex-row items-center"
                style={{ height: STRIP_HEIGHT, maxWidth: MAX_TAB_WIDTH }}
              >
                <View
                  pointerEvents="none"
                  className={cn(
                    "absolute inset-x-0 rounded-full",
                    active ? "bg-foreground" : "bg-subtle",
                  )}
                  style={{ height: TAB_HEIGHT, top: (STRIP_HEIGHT - TAB_HEIGHT) / 2 }}
                />
                <Pressable
                  accessibilityRole="tab"
                  accessibilityState={{ selected: active }}
                  accessibilityLabel={waiting ? gt`${{ title: tab.title }}, needs you` : tab.title}
                  accessibilityHint={
                    active ? gt`Current open thread.` : gt`Tap to switch, long-press to close.`
                  }
                  accessibilityActions={
                    active ? undefined : [{ name: "closeTab", label: gt`Close tab` }]
                  }
                  onAccessibilityAction={(event) => {
                    if (event.nativeEvent.actionName === "closeTab") close(tab.key);
                  }}
                  delayLongPress={CLOSE_LONG_PRESS_MS}
                  onLongPress={() => close(tab.key)}
                  onPress={() => {
                    if (active) return;
                    void Haptics.selectionAsync();
                    open(tab.key);
                  }}
                  className={cn(
                    "min-w-0 shrink flex-row items-center gap-1.5 active:opacity-70",
                    active ? "pl-[11px]" : "px-[11px]",
                  )}
                  style={{ height: STRIP_HEIGHT }}
                >
                  {waiting ? (
                    <View className="size-1.5 shrink-0 rounded-full bg-warning-foreground" />
                  ) : null}
                  <Text
                    numberOfLines={1}
                    ellipsizeMode="tail"
                    className={cn(
                      "min-w-0 shrink text-[13.5px]",
                      active ? "font-t3-medium text-screen" : "text-foreground-muted",
                    )}
                  >
                    {threadTabLabel(tab.title, wordCount)}
                  </Text>
                </Pressable>
                {active ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={gt`Close ${{ title: tab.title }} tab`}
                    onPress={() => close(tab.key)}
                    hitSlop={{ top: 0, bottom: 0, left: 4, right: 8 }}
                    className="items-center justify-center pr-1.5 active:opacity-60"
                    style={{ width: CLOSE_WIDTH, height: STRIP_HEIGHT }}
                  >
                    <SymbolView name="xmark" size={10} tintColorClassName="accent-screen" />
                  </Pressable>
                ) : null}
              </View>
            );
          })}
        </ScrollView>
        {/* On the Duo the rule would stop at the column edge, short of the rail; the chips stand alone. */}
        {props.divider ? (
          <View
            pointerEvents="none"
            className="absolute inset-x-0 bottom-0 h-px bg-border-subtle"
          />
        ) : null}
      </View>
    </GestureDetector>
  );
}
