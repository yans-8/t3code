import { cn } from "~/lib/utils";
import { observeVisibleAnimation } from "~/lib/visibleAnimation";

import { ThreadTitleIcon } from "./threadTitleIcon";

/**
 * What a row's emoji carries, as on the iPhone: an arc around it while it runs (gray and slower
 * while it waits on another thread), a corner dot while it waits on you or has an unread reply,
 * a corner mark when its run failed or hit a limit.
 */
export type ThreadTileState =
  | "running"
  | "waiting"
  | "needsYou"
  | "unread"
  | "failed"
  | "limited"
  | "offline"
  | null;

const DOT_CLASS_NAME = {
  needsYou: "bg-warning",
  unread: "bg-destructive",
  failed: "bg-error",
  limited: "bg-warning",
} as const;

/**
 * The thread's emoji with its live state drawn on it, so the row's right edge is free for the
 * time. The state's words stay in the row's accessible name; this is drawn for the eye only.
 */
export function ThreadStatusTile(props: {
  readonly title: string;
  readonly state: ThreadTileState;
}) {
  const { state } = props;
  const ringed = state === "running" || state === "waiting";
  return (
    <span
      aria-hidden
      data-thread-tile-state={state ?? undefined}
      className={cn(
        "relative inline-flex size-5 shrink-0 items-center justify-center",
        state === "offline" && "opacity-45",
      )}
    >
      {/* The icon shrinks inside the ring so the arc circles it with a clear gap instead of
          crossing its artwork (Yan, 2026-12-10). */}
      <span
        data-thread-tile-icon
        className={cn(
          "inline-flex transition-transform duration-200 ease-out motion-reduce:transition-none",
          ringed && "scale-[0.7]",
        )}
      >
        <ThreadTitleIcon title={props.title} />
      </span>
      {ringed ? (
        <svg
          ref={observeVisibleAnimation}
          data-thread-tile-ring
          viewBox="0 0 20 20"
          className={cn(
            "pointer-events-none absolute inset-0 size-5",
            // Waiting turns like Working, gray and slower, so it reads as calmer (Yan, 2026-12-09).
            state === "running"
              ? "text-info motion-safe:visible-animate-spin"
              : "text-muted-foreground/70 motion-safe:visible-animate-spin-slow",
          )}
        >
          <circle
            cx="10"
            cy="10"
            r="9.2"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeOpacity="0.18"
          />
          <circle
            data-thread-tile-arc
            cx="10"
            cy="10"
            r="9.2"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeDasharray="22 100"
          />
        </svg>
      ) : null}
      {state === "needsYou" || state === "unread" ? (
        <span
          data-unread-dot={state === "unread" ? "" : undefined}
          className={cn(
            "pointer-events-none absolute -end-0.5 -top-0.5 size-2 rounded-full ring-2 ring-sidebar",
            DOT_CLASS_NAME[state],
          )}
        />
      ) : null}
      {state === "failed" || state === "limited" ? (
        <span
          className={cn(
            "pointer-events-none absolute -end-0.5 -bottom-0.5 flex size-2.5 items-center justify-center rounded-full text-5xs leading-none font-bold text-white ring-2 ring-sidebar",
            DOT_CLASS_NAME[state],
          )}
        >
          !
        </span>
      ) : null}
    </span>
  );
}
