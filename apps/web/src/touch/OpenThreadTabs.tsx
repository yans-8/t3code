import { parseScopedThreadKey, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { useRouter } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { useEffect, useEffectEvent, useRef } from "react";

import { useNeedsYouQueue } from "../components/nextNeedsYou";
import { useLocalStorage, writeLocalStorageValue } from "../hooks/useLocalStorage";
import { cn } from "../lib/utils";
import { useQuietThreadShells } from "../state/entities";
import { buildThreadRouteParams } from "../threadRoutes";
import {
  closeThreadTab,
  neighborThreadTab,
  openThreadTab,
  parseStoredThreadTabs,
  resolveThreadTabSwipe,
} from "@t3tools/client-runtime/personal/open-thread-tabs";

const OPEN_THREAD_TABS_STORAGE_KEY = "t3code:touch-open-thread-tabs:v1";
const StoredTabs = Schema.Array(Schema.String);
const NO_TABS: ReadonlyArray<string> = [];
// Long enough that a tap or the start of a scroll never closes a tab.
const CLOSE_LONG_PRESS_MS = 500;
// A finger that drifts this far is scrolling the strip, not pressing a tab.
const LONG_PRESS_SLOP_PX = 10;

function writeTabs(update: (tabs: ReadonlyArray<string>) => ReadonlyArray<string>) {
  writeLocalStorageValue(
    OPEN_THREAD_TABS_STORAGE_KEY,
    (stored) => update(parseStoredThreadTabs(stored)),
    NO_TABS,
    StoredTabs,
  );
}

/**
 * Browser-style tabs of recently opened threads, under the thread header in the touch layout.
 * Tap to switch, long-press to close, swipe the header sideways for the neighbor tab.
 */
export function OpenThreadTabs({ activeKey }: { readonly activeKey: string }) {
  const gt = useGT();
  const router = useRouter();
  const [storedTabs] = useLocalStorage(OPEN_THREAD_TABS_STORAGE_KEY, NO_TABS, StoredTabs);
  const shells = useQuietThreadShells();
  const needsYouKeys = new Set(useNeedsYouQueue().map((entry) => entry.key));
  const stripRef = useRef<HTMLDivElement>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- records the opened thread in device-local storage, outside React state
  useEffect(() => {
    writeTabs((tabs) => openThreadTab(tabs, activeKey));
  }, [activeKey]);

  const titleByKey = new Map(
    shells.map(
      (shell) =>
        [
          scopedThreadKey({ environmentId: shell.environmentId, threadId: shell.id }),
          shell.title,
        ] as const,
    ),
  );
  // A deleted thread keeps its stored tab until closed, but shows no tab.
  const tabs = parseStoredThreadTabs(storedTabs).filter((key) => titleByKey.has(key));

  const open = (key: string | null) => {
    const ref = key === null ? null : parseScopedThreadKey(key);
    if (ref === null) {
      void router.navigate({ to: "/" });
      return;
    }
    void router.navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(ref) });
  };
  const close = (key: string) => {
    const result = closeThreadTab(tabs, key, activeKey);
    writeTabs((stored) => stored.filter((tab) => tab !== key));
    if (key === activeKey) open(result.next);
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the open tab in view after switching
  useEffect(() => {
    stripRef.current
      ?.querySelector<HTMLElement>(`[data-thread-tab="${CSS.escape(activeKey)}"]`)
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [activeKey]);

  // The header above the strip is the swipe surface, like Safari's address bar.
  const onSwipe = useEffectEvent((direction: -1 | 1) => {
    const neighbor = neighborThreadTab(tabs, activeKey, direction);
    if (neighbor !== null) open(neighbor);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- pointer listeners on the sibling thread header for the tab swipe
  useEffect(() => {
    const header = stripRef.current?.parentElement?.querySelector<HTMLElement>(
      ":scope > [data-chat-header]",
    );
    if (!header) return;
    let start: { id: number; x: number; y: number } | null = null;
    const onDown = (event: PointerEvent) => {
      start = { id: event.pointerId, x: event.clientX, y: event.clientY };
    };
    const onUp = (event: PointerEvent) => {
      if (start === null || event.pointerId !== start.id) return;
      const direction = resolveThreadTabSwipe(event.clientX - start.x, event.clientY - start.y);
      start = null;
      if (direction !== null) onSwipe(direction);
    };
    const onCancel = () => {
      start = null;
    };
    header.addEventListener("pointerdown", onDown);
    header.addEventListener("pointerup", onUp);
    header.addEventListener("pointercancel", onCancel);
    return () => {
      header.removeEventListener("pointerdown", onDown);
      header.removeEventListener("pointerup", onUp);
      header.removeEventListener("pointercancel", onCancel);
    };
  }, []);

  if (tabs.length < 2) return <div ref={stripRef} hidden />;
  return (
    <div
      ref={stripRef}
      role="tablist"
      aria-label={gt("Open threads")}
      data-open-thread-tabs=""
      className="flex shrink-0 gap-1 overflow-x-auto border-b border-border px-(--workspace-gutter-start) pb-1.5 [scrollbar-width:none]"
    >
      {tabs.map((key) => (
        <ThreadTab
          key={key}
          threadKey={key}
          title={titleByKey.get(key) ?? ""}
          active={key === activeKey}
          needsYou={needsYouKeys.has(key)}
          onOpen={() => open(key)}
          onClose={() => close(key)}
        />
      ))}
    </div>
  );
}

function ThreadTab(props: {
  readonly threadKey: string;
  readonly title: string;
  readonly active: boolean;
  readonly needsYou: boolean;
  readonly onOpen: () => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const press = useRef<{ timer: number; x: number; y: number } | null>(null);
  const longPressed = useRef(false);
  const cancelPress = () => {
    if (press.current !== null) window.clearTimeout(press.current.timer);
    press.current = null;
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears a pending long-press timer when the tab goes away mid-press
  useEffect(
    () => () => {
      if (press.current !== null) window.clearTimeout(press.current.timer);
    },
    [],
  );
  return (
    <button
      type="button"
      role="tab"
      aria-selected={props.active}
      aria-label={props.needsYou ? gt("{title}, needs you", { title: props.title }) : props.title}
      data-thread-tab={props.threadKey}
      className={cn(
        "relative flex h-11 max-w-40 min-w-0 shrink-0 cursor-pointer select-none items-center gap-1.5 rounded-lg px-3 text-sm [-webkit-touch-callout:none]",
        props.active
          ? "bg-accent font-medium text-foreground"
          : "text-muted-foreground active:bg-accent/60",
      )}
      onPointerDown={(event) => {
        longPressed.current = false;
        cancelPress();
        const timer = window.setTimeout(() => {
          press.current = null;
          longPressed.current = true;
          props.onClose();
        }, CLOSE_LONG_PRESS_MS);
        press.current = { timer, x: event.clientX, y: event.clientY };
      }}
      onPointerMove={(event) => {
        const start = press.current;
        if (
          start !== null &&
          Math.hypot(event.clientX - start.x, event.clientY - start.y) > LONG_PRESS_SLOP_PX
        ) {
          cancelPress();
        }
      }}
      onPointerUp={cancelPress}
      onPointerCancel={cancelPress}
      onPointerLeave={cancelPress}
      onContextMenu={(event) => event.preventDefault()}
      onClick={() => {
        if (longPressed.current) {
          longPressed.current = false;
          return;
        }
        if (!props.active) props.onOpen();
      }}
    >
      {props.needsYou ? (
        <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-warning" />
      ) : null}
      <span className="min-w-0 truncate">{props.title}</span>
    </button>
  );
}
