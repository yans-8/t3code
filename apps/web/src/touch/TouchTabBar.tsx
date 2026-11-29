import { formatNeedsYouBadge } from "@t3tools/client-runtime/personal/needs-you";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { useLocation, useParams, useRouter } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { BellDotIcon, Columns3Icon, ListIcon, SunsetIcon, type LucideIcon } from "lucide-react";
import { useEffect } from "react";

import { useNeedsYouQueue } from "../components/nextNeedsYou";
import {
  openSessionMode,
  sessionCoordinatorRefFromParams,
  startSessionMode,
} from "../components/sessionMode/sessionModeNavigation";
import { useSidebar } from "../components/ui/sidebar";
import { cn } from "../lib/utils";
import { resolveActiveTouchTab, type TouchTab } from "./touchTabBar.logic";
import { useTextEntryFocused } from "./useTextEntryFocused";

// The Session tab returns to the last session opened in this app run, else starts one.
let lastSessionCoordinator: ScopedThreadRef | null = null;

/** The phone layout's bottom bar: Needs you, Threads, Session, Today. */
export function TouchTabBar() {
  const gt = useGT();
  const router = useRouter();
  const pathname = useLocation({ select: (location) => location.pathname });
  const params = useParams({ strict: false });
  const { openMobile, setOpenMobile } = useSidebar();
  const needsYouCount = useNeedsYouQueue().length;
  // The keyboard covers the bar anyway; hiding it gives the composer the room.
  const hidden = useTextEntryFocused();
  const active = resolveActiveTouchTab({ pathname, threadsSheetOpen: openMobile });
  const { sessionEnvironmentId, sessionThreadId } = params;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- remembers the open session for the Session tab, outside React state
  useEffect(() => {
    const coordinator = sessionCoordinatorRefFromParams({ sessionEnvironmentId, sessionThreadId });
    if (coordinator !== null) lastSessionCoordinator = coordinator;
  }, [sessionEnvironmentId, sessionThreadId]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells page CSS to leave room for the bar while it shows
  useEffect(() => {
    if (hidden) return;
    const root = document.documentElement;
    root.dataset.touchTabbar = "";
    return () => {
      delete root.dataset.touchTabbar;
    };
  }, [hidden]);

  const select = (tab: TouchTab) => {
    if (tab === "threads") {
      setOpenMobile(!openMobile);
      return;
    }
    setOpenMobile(false);
    if (tab === active) return;
    if (tab === "needs-you") void router.navigate({ to: "/" });
    else if (tab === "today") void router.navigate({ to: "/end-of-day" });
    else if (lastSessionCoordinator !== null) void openSessionMode(router, lastSessionCoordinator);
    else void startSessionMode(router);
  };

  if (hidden) return null;
  const items: ReadonlyArray<{
    readonly tab: TouchTab;
    readonly label: string;
    readonly icon: LucideIcon;
    readonly badge?: string | null;
  }> = [
    {
      tab: "needs-you",
      label: gt("Needs you", { $context: "phone tab: threads waiting on the user" }),
      icon: BellDotIcon,
      badge: formatNeedsYouBadge(needsYouCount),
    },
    { tab: "threads", label: gt("Threads", { $context: "phone tab" }), icon: ListIcon },
    {
      tab: "session",
      label: gt("Session", { $context: "phone tab: session mode" }),
      icon: Columns3Icon,
    },
    {
      tab: "today",
      label: gt("Today", { $context: "phone tab: end-of-day summary" }),
      icon: SunsetIcon,
    },
  ];
  return (
    <nav
      aria-label={gt("Main tabs")}
      data-touch-tab-bar=""
      className="fixed inset-x-0 bottom-0 z-40 flex border-t border-border bg-background pb-safe pl-safe pr-safe"
    >
      {items.map((item) => {
        const Icon = item.icon;
        const selected = item.tab === active;
        return (
          <button
            key={item.tab}
            type="button"
            aria-current={selected ? "page" : undefined}
            aria-label={
              item.badge
                ? gt("{label}, {count}", { label: item.label, count: item.badge })
                : undefined
            }
            onClick={() => select(item.tab)}
            className={cn(
              "flex h-(--touch-tabbar-height) min-w-0 flex-1 cursor-pointer select-none flex-col items-center justify-center gap-0.5 text-2xs font-medium [-webkit-touch-callout:none]",
              selected ? "text-foreground" : "text-muted-foreground",
            )}
          >
            <span className="relative">
              <Icon aria-hidden className="size-5.5" strokeWidth={selected ? 2.25 : 1.75} />
              {item.badge ? (
                <span
                  aria-hidden
                  className="absolute -top-1.5 left-3.5 min-w-4.5 rounded-full bg-background px-1 text-center text-2xs leading-4.5 font-semibold text-warning-foreground tabular-nums ring-1 ring-warning/50"
                >
                  {item.badge}
                </span>
              ) : null}
            </span>
            <span className="max-w-full truncate">{item.label}</span>
          </button>
        );
      })}
    </nav>
  );
}
