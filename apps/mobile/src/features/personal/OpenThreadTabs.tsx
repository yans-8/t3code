import { useAtomValue } from "@effect/atom-react";
import { parseScopedThreadKey } from "@t3tools/client-runtime/environment";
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
import { AsyncResult } from "effect/reactivity";
import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
import { useEffect, useRef, type ReactNode } from "react";
import { Pressable, ScrollView, type ScrollViewInstance, View } from "react-native";
import { GestureDetector, usePanGesture } from "react-native-gesture-handler";
import { scheduleOnRN } from "react-native-worklets";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { useBarInset } from "../../components/ui/useBarInset";
import { cn } from "../../lib/cn";
import { rootNavigationRef } from "../../lib/rootNavigation";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { environmentThreadShells } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { openThreadDetail, useNeedsYouKeys, useOpenThreadKey } from "./needs-you-state";
import { PERSONAL_SHELL } from "./personal-shell";

/** Compact row of horizontally scrollable thread pills under the thread title bar. */
const STRIP_HEIGHT = 44;
const TAB_HEIGHT = 36;
const CLOSE_LONG_PRESS_MS = 500;
/** Leave the left screen edge free for UIKit's interactive swipe-back gesture. */
const BACK_EDGE_GUARD_PX = 24;

const NO_TABS: ReadonlyArray<string> = [];

function useOpenThreadTabs(): {
  readonly tabs: ReadonlyArray<{ readonly key: string; readonly title: string }>;
  readonly stored: ReadonlyArray<string>;
  readonly activeKeys: ReadonlySet<string>;
  readonly shellsLoaded: boolean;
} {
  const preferences = useAtomValue(mobilePreferencesAtom);
  const stored = AsyncResult.isSuccess(preferences)
    ? parseStoredThreadTabs(preferences.value.openThreadTabs)
    : NO_TABS;
  const shells = useAtomValue(environmentThreadShells.quietThreadShellsAtom);
  const shellByKey = new Map<string, (typeof shells)[number]>();
  const activeKeys = new Set<string>();
  for (const shell of shells) {
    if (shell.archivedAt !== null) continue;
    const key = `${shell.environmentId}:${shell.id}`;
    shellByKey.set(key, shell);
    activeKeys.add(key);
  }
  const tabs = stored.flatMap((key) => {
    const shell = shellByKey.get(key);
    return shell ? [{ key, title: resolveThreadTitleText(shell.title, shell.source) }] : [];
  });
  return { tabs, stored, activeKeys, shellsLoaded: shells.length > 0 };
}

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
  const { tabs, stored, activeKeys, shellsLoaded } = useOpenThreadTabs();
  const savePreferences = useAtomCommand(saveMobilePreferences, { reportFailure: false });
  const lastPrunedRef = useRef<string | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- prunes archived/deleted thread keys from persisted preferences so zombies never eat the 8-tab cap
  useEffect(() => {
    if (!PERSONAL_SHELL || !shellsLoaded || stored.length === 0) return;
    const pruned = pruneOpenThreadTabs(stored, activeKeys);
    if (pruned.length === stored.length) return;
    const signature = pruned.join("|");
    if (lastPrunedRef.current === signature) return;
    lastPrunedRef.current = signature;
    void savePreferences({
      transform: (current) => ({
        openThreadTabs: pruneOpenThreadTabs(
          parseStoredThreadTabs(current.openThreadTabs ?? stored),
          activeKeys,
        ),
      }),
    });
  }, [activeKeys, savePreferences, shellsLoaded, stored]);

  if (!PERSONAL_SHELL) return props.children;
  const shown = props.threadKey !== null && props.threadKey === openKey && tabs.length >= 2;
  return (
    // Always the same tree, so the strip appearing never remounts the thread screen.
    <HeaderHeightContext value={barInset + (shown ? STRIP_HEIGHT : 0)}>
      {props.children}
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
            <OpenThreadTabStrip activeKey={props.threadKey} />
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

function OpenThreadTabStrip(props: { readonly activeKey: string }) {
  const gt = useGT();
  const { tabs, stored } = useOpenThreadTabs();
  const needsYou = useNeedsYouKeys();
  const savePreferences = useAtomCommand(saveMobilePreferences, { reportFailure: false });
  const scrollRef = useRef<ScrollViewInstance>(null);
  const tabLayouts = useRef(new Map<string, { x: number; width: number }>());
  const keys = tabs.map((tab) => tab.key);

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
    const layout = tabLayouts.current.get(props.activeKey);
    if (!layout) return;
    scrollRef.current?.scrollTo({ x: Math.max(0, layout.x - 16), animated: true });
  }, [props.activeKey]);

  const swipeNeighbor = (dx: number, dy: number) => {
    const direction = resolveThreadTabSwipe(dx, dy);
    if (direction === null) return;
    const neighbor = neighborThreadTab(keys, props.activeKey, direction);
    if (neighbor !== null) {
      void Haptics.selectionAsync();
      open(neighbor);
    }
  };

  const pan = usePanGesture({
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
        accessibilityLabel={gt("Open threads")}
        className="flex-1 justify-center border-b border-border-subtle"
      >
        <ScrollView
          ref={scrollRef}
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerClassName="items-center gap-1.5 px-3"
        >
          {tabs.map((tab) => {
            const active = tab.key === props.activeKey;
            const waiting = needsYou.has(tab.key);
            return (
              <View
                key={tab.key}
                onLayout={(event) => {
                  tabLayouts.current.set(tab.key, {
                    x: event.nativeEvent.layout.x,
                    width: event.nativeEvent.layout.width,
                  });
                }}
                className={cn(
                  "flex-row items-center rounded-full border",
                  active ? "border-border bg-subtle-strong" : "border-transparent bg-subtle/60",
                )}
                style={{ height: TAB_HEIGHT, minWidth: 76, maxWidth: 176 }}
              >
                <Pressable
                  accessibilityRole="tab"
                  accessibilityState={{ selected: active }}
                  accessibilityLabel={
                    waiting ? gt("{title}, needs you", { title: tab.title }) : tab.title
                  }
                  accessibilityHint={
                    active ? gt("Current open thread.") : gt("Tap to switch, long-press to close.")
                  }
                  delayLongPress={CLOSE_LONG_PRESS_MS}
                  onLongPress={() => close(tab.key)}
                  onPress={() => {
                    if (active) return;
                    void Haptics.selectionAsync();
                    open(tab.key);
                  }}
                  className={cn(
                    "min-w-0 flex-1 flex-row items-center gap-1.5 active:opacity-70",
                    active ? "pl-3 pr-1" : "px-3",
                  )}
                  style={{ height: TAB_HEIGHT }}
                >
                  {waiting ? (
                    <View className="size-1.5 shrink-0 rounded-full bg-warning-foreground" />
                  ) : null}
                  <Text
                    numberOfLines={1}
                    className={cn(
                      "min-w-0 shrink text-xs",
                      active ? "font-t3-semibold text-foreground" : "text-foreground-muted",
                    )}
                  >
                    {tab.title}
                  </Text>
                </Pressable>
                {active ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={gt("Close {title} tab", { title: tab.title })}
                    hitSlop={6}
                    onPress={() => close(tab.key)}
                    className="size-7 items-center justify-center pr-1 active:opacity-60"
                  >
                    <SymbolView
                      name="xmark"
                      size={11}
                      tintColorClassName="accent-foreground-muted"
                    />
                  </Pressable>
                ) : null}
              </View>
            );
          })}
        </ScrollView>
      </View>
    </GestureDetector>
  );
}
