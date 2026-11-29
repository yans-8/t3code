import { useAtomValue } from "@effect/atom-react";
import { parseScopedThreadKey } from "@t3tools/client-runtime/environment";
import {
  closeThreadTab,
  neighborThreadTab,
  parseStoredThreadTabs,
  resolveThreadTabSwipe,
} from "@t3tools/client-runtime/personal/open-thread-tabs";
import { HeaderHeightContext } from "@react-navigation/elements";
import { StackActions } from "@react-navigation/native";
import { AsyncResult } from "effect/reactivity";
import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
import { useRef, type ReactNode } from "react";
import { Pressable, View, type GestureResponderEvent } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { useBarInset } from "../../components/ui/useBarInset";
import { cn } from "../../lib/cn";
import { rootNavigationRef } from "../../lib/rootNavigation";
import { useAtomCommand } from "../../state/use-atom-command";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { environmentThreadShells } from "../../state/threads";
import { openThreadDetail, useNeedsYouKeys, useOpenThreadKey } from "./needs-you-state";
import { PERSONAL_SHELL } from "./personal-shell";

/** One row of finger-sized tabs. */
const STRIP_HEIGHT = 52;
const TAB_HEIGHT = 44;
// Long enough that a tap or the start of a swipe never closes a tab.
const CLOSE_LONG_PRESS_MS = 500;
// A finger that drifts this far is swiping, not pressing a tab.
const SWIPE_SLOP_PX = 10;

const NO_TABS: ReadonlyArray<string> = [];

function useOpenThreadTabs(): {
  readonly tabs: ReadonlyArray<{ readonly key: string; readonly title: string }>;
  readonly stored: ReadonlyArray<string>;
} {
  const preferences = useAtomValue(mobilePreferencesAtom);
  const stored = AsyncResult.isSuccess(preferences)
    ? parseStoredThreadTabs(preferences.value.openThreadTabs)
    : NO_TABS;
  const shells = useAtomValue(environmentThreadShells.quietThreadShellsAtom);
  const titleByKey = new Map<string, string>(
    shells.flatMap((shell) =>
      shell.archivedAt === null ? [[`${shell.environmentId}:${shell.id}`, shell.title]] : [],
    ),
  );
  // A deleted or archived thread keeps its stored tab until closed, but shows no tab.
  const tabs = stored.flatMap((key) => {
    const title = titleByKey.get(key);
    return title === undefined ? [] : [{ key, title }];
  });
  return { tabs, stored };
}

/**
 * The open thread's content with browser-style tabs of recently opened threads pinned under the
 * thread's title bar: up to 8, newest left, a gold dot on those that need the user. Tap to jump,
 * long-press to close, swipe the row sideways for the neighbor tab. The content's top inset
 * grows by the row, so nothing hides under it.
 */
export function OpenThreadTabsFrame(props: {
  /** The scoped key of the thread the content shows; only the workspace's open thread gets tabs. */
  readonly threadKey: string | null;
  readonly children: ReactNode;
}) {
  const barInset = useBarInset();
  const openKey = useOpenThreadKey();
  const { tabs } = useOpenThreadTabs();
  if (!PERSONAL_SHELL) return props.children;
  const shown = props.threadKey !== null && props.threadKey === openKey && tabs.length >= 2;
  return (
    // Always the same tree, so the strip appearing never remounts the thread screen.
    <HeaderHeightContext value={barInset + (shown ? STRIP_HEIGHT : 0)}>
      {props.children}
      {shown && props.threadKey !== null ? (
        <View
          className="absolute inset-x-0 bg-screen"
          style={{ top: barInset, height: STRIP_HEIGHT }}
        >
          <OpenThreadTabStrip activeKey={props.threadKey} />
        </View>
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
  const swipeStart = useRef<{ readonly x: number; readonly y: number } | null>(null);
  // A finger that travelled is swiping the row, so the tab it lifts on must not open.
  const moved = useRef(false);
  const keys = tabs.map((tab) => tab.key);

  const open = (key: string | null) => {
    const ref = key === null ? null : parseScopedThreadKey(key);
    if (ref !== null) {
      openThreadDetail(ref);
      return;
    }
    // The last tab closed: back to the list.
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
  const onTouchStart = (event: GestureResponderEvent) => {
    swipeStart.current = { x: event.nativeEvent.pageX, y: event.nativeEvent.pageY };
    moved.current = false;
  };
  const onTouchMove = (event: GestureResponderEvent) => {
    const start = swipeStart.current;
    if (start === null || moved.current) return;
    moved.current =
      Math.hypot(event.nativeEvent.pageX - start.x, event.nativeEvent.pageY - start.y) >
      SWIPE_SLOP_PX;
  };
  const onTouchEnd = (event: GestureResponderEvent) => {
    const start = swipeStart.current;
    swipeStart.current = null;
    if (start === null) return;
    const direction = resolveThreadTabSwipe(
      event.nativeEvent.pageX - start.x,
      event.nativeEvent.pageY - start.y,
    );
    if (direction === null) return;
    const neighbor = neighborThreadTab(keys, props.activeKey, direction);
    if (neighbor !== null) {
      void Haptics.selectionAsync();
      open(neighbor);
    }
  };

  return (
    <View
      accessibilityRole="tablist"
      accessibilityLabel={gt("Open threads")}
      className="flex-1 flex-row items-center gap-1 border-b border-border-subtle px-3"
      onTouchStart={onTouchStart}
      onTouchMove={onTouchMove}
      onTouchEnd={onTouchEnd}
      onTouchCancel={() => {
        swipeStart.current = null;
      }}
    >
      {tabs.map((tab) => {
        const active = tab.key === props.activeKey;
        const waiting = needsYou.has(tab.key);
        return (
          <Pressable
            key={tab.key}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            accessibilityLabel={
              waiting ? gt("{title}, needs you", { title: tab.title }) : tab.title
            }
            accessibilityHint={gt("Long-press to close the tab.")}
            delayLongPress={CLOSE_LONG_PRESS_MS}
            onLongPress={() => close(tab.key)}
            onPress={() => {
              if (!active && !moved.current) open(tab.key);
            }}
            className={cn(
              "min-w-0 flex-1 flex-row items-center justify-center gap-1.5 rounded-lg px-2",
              active ? "bg-subtle-strong" : "active:bg-subtle",
            )}
            style={{ height: TAB_HEIGHT, minWidth: TAB_HEIGHT, maxWidth: 160 }}
          >
            {waiting ? <View className="size-1.5 shrink-0 rounded-full bg-warning" /> : null}
            <Text
              numberOfLines={1}
              className={cn(
                "min-w-0 shrink text-sm",
                active ? "font-t3-medium text-foreground" : "text-foreground-muted",
              )}
            >
              {tab.title}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}
