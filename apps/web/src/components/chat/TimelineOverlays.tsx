import { T, useGT } from "gt-react";
import { ChevronDownIcon, LockIcon, LockOpenIcon, PaperclipIcon } from "lucide-react";

import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

export function WorkspaceFileDropOverlay() {
  return (
    <div
      className="pointer-events-none absolute inset-2 z-40 flex items-center justify-center rounded-2xl border-2 border-dashed border-primary/60 bg-primary/[0.035]"
      data-chat-workspace-drop-overlay="true"
    >
      <div
        role="status"
        className="flex items-center gap-2 rounded-full border border-primary/25 bg-background/95 px-4 py-2.5 text-sm font-medium text-foreground shadow-lg"
      >
        <PaperclipIcon className="size-4 text-primary" aria-hidden="true" />
        <T>Drop files to attach</T>
      </div>
    </div>
  );
}

/**
 * Sits `bottom` pixels up, clear of the composer and its attached banners. The summary names
 * what waits at the end of the timeline, which is out of view while it shows.
 */
export function ScrollToEndButton(props: {
  readonly bottom: number | undefined;
  readonly summary: string | null;
  readonly onScrollToEnd: () => void;
}) {
  return (
    <div
      className="chat-scroll-to-bottom pointer-events-none absolute z-30 flex justify-center py-1.5"
      style={{ bottom: props.bottom }}
    >
      <ScrollToEndPill summary={props.summary} onScrollToEnd={props.onScrollToEnd} />
    </div>
  );
}

function ScrollToEndPill(props: {
  readonly summary: string | null;
  readonly newReply?: boolean;
  readonly newReplyCount?: number | undefined;
  readonly onScrollToEnd: () => void;
}) {
  return (
    <Button
      data-scroll-to-end="true"
      onPointerDown={(event) => event.preventDefault()}
      onClick={props.onScrollToEnd}
      className="pointer-events-auto"
      size="xs"
      variant="glass"
    >
      <ChevronDownIcon className="size-3.5" />
      {props.newReply ? <T>Jump to new reply</T> : <T>Scroll to end</T>}
      {props.newReply && (props.newReplyCount ?? 0) > 1 ? (
        <span className="font-semibold tabular-nums">{props.newReplyCount}</span>
      ) : null}
      {props.summary === null ? null : (
        <span className="text-muted-foreground">
          <span aria-hidden>· </span>
          {props.summary}
        </span>
      )}
    </Button>
  );
}

/**
 * The scroll-to-end pill with the scroll lock beside it. Unlocked and following, only the
 * lock shows, and only while the pointer is over the conversation. Locked, the timeline holds
 * its position against new content; scrolling to the end also unlocks it.
 */
export function TimelineScrollControls(props: {
  readonly bottom: number | undefined;
  readonly summary: string | null;
  readonly showScrollToEnd: boolean;
  readonly newReply?: boolean;
  readonly newReplyCount?: number | undefined;
  readonly locked: boolean;
  readonly lockShortcutLabel: string | null;
  readonly onToggleLock: () => void;
  readonly onScrollToEnd: () => void;
}) {
  const gt = useGT();
  const lockLabel = props.locked ? gt("Unlock scroll position") : gt("Lock scroll position");
  const shortcut = props.lockShortcutLabel;
  const lockTooltip =
    shortcut === null
      ? lockLabel
      : props.locked
        ? gt("Unlock scroll position ({shortcut})", { shortcut })
        : gt("Lock scroll position ({shortcut})", { shortcut });
  const showScrollToEnd = props.showScrollToEnd || props.locked || props.newReply;
  return (
    <div
      className={cn(
        "pointer-events-none z-30 flex shrink-0 justify-center gap-1.5 py-1",
        props.bottom === undefined
          ? "chat-composer-lane relative"
          : "chat-scroll-to-bottom absolute",
      )}
      style={{ bottom: props.bottom }}
    >
      {showScrollToEnd ? (
        <ScrollToEndPill
          summary={props.summary}
          newReply={props.newReply ?? false}
          newReplyCount={props.newReplyCount}
          onScrollToEnd={props.onScrollToEnd}
        />
      ) : null}
      <span
        className={cn(
          "pointer-events-auto inline-flex",
          !showScrollToEnd &&
            "opacity-0 transition-opacity duration-150 focus-within:opacity-100 group-hover/conversation:opacity-100 pointer-coarse:hidden",
        )}
      >
        <SharedTooltipTrigger
          render={
            <Button
              aria-label={lockLabel}
              aria-pressed={props.locked}
              data-scroll-lock={props.locked ? "locked" : "unlocked"}
              onPointerDown={(event) => event.preventDefault()}
              onClick={props.onToggleLock}
              size={props.locked ? "xs" : "icon-xs"}
              variant={props.locked ? "glass-primary" : "glass"}
            />
          }
          label={lockTooltip}
        >
          {props.locked ? (
            <>
              <LockIcon className="size-3.5" />
              <T>Scroll locked</T>
            </>
          ) : (
            <LockOpenIcon className="size-3.5" />
          )}
        </SharedTooltipTrigger>
      </span>
    </div>
  );
}
