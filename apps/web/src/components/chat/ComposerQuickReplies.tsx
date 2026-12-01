import { useGT } from "gt-react";
import { KeyboardIcon, ReplyIcon, XIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { useStableCallback } from "~/hooks/useStableCallback";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { AUTO_CONTINUE_DELAY_SECONDS, QUICK_REPLY_LONG_PRESS_MS } from "./quickReplies.logic";

interface QuickReplyHandlers {
  readonly onSend: (text: string) => void;
  readonly onEdit: (text: string) => void;
}

function QuickReplyButton({
  text,
  predicted,
  onSend,
  onEdit,
}: QuickReplyHandlers & { readonly text: string; readonly predicted: boolean }) {
  const gt = useGT();
  const pressTimerRef = useRef<number | null>(null);
  const longPressedRef = useRef(false);
  const clearPressTimer = () => {
    if (pressTimerRef.current === null) return;
    window.clearTimeout(pressTimerRef.current);
    pressTimerRef.current = null;
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears a pending long-press timer when the row goes away mid-press
  useEffect(
    () => () => {
      if (pressTimerRef.current !== null) window.clearTimeout(pressTimerRef.current);
    },
    [],
  );
  return (
    <Button
      type="button"
      size={predicted ? "sm-multiline" : "xs"}
      variant={predicted ? "ghost-muted-inset" : "ghost-muted"}
      aria-label={predicted ? gt("Insert suggested reply: {reply}", { reply: text }) : undefined}
      className={predicted ? "min-w-0 max-w-full shrink" : undefined}
      // Keeps focus in the composer; keyboard users still reach the buttons with Tab.
      onPointerDown={(event) => {
        event.preventDefault();
        if (event.button !== 0) return;
        longPressedRef.current = false;
        clearPressTimer();
        pressTimerRef.current = window.setTimeout(() => {
          pressTimerRef.current = null;
          longPressedRef.current = true;
          onEdit(text);
        }, QUICK_REPLY_LONG_PRESS_MS);
      }}
      onPointerUp={clearPressTimer}
      onPointerLeave={clearPressTimer}
      onPointerCancel={clearPressTimer}
      onContextMenu={(event) => {
        if (longPressedRef.current || pressTimerRef.current !== null) event.preventDefault();
      }}
      onClick={(event) => {
        if (longPressedRef.current) {
          longPressedRef.current = false;
          return;
        }
        if (predicted || event.shiftKey) onEdit(text);
        else onSend(text);
      }}
    >
      <span
        className={
          predicted ? "min-w-0 text-start whitespace-pre-wrap wrap-anywhere" : "min-w-0 truncate"
        }
      >
        {text}
      </span>
    </Button>
  );
}

export function ComposerQuickReplies({
  replies,
  predicted,
  canTabInsert,
  onSend,
  onEdit,
  onDismiss,
}: QuickReplyHandlers & {
  readonly replies: ReadonlyArray<string>;
  readonly predicted: string | null;
  readonly canTabInsert?: boolean;
  readonly onSend: (text: string) => void;
  readonly onEdit: (text: string) => void;
  readonly onDismiss?: () => void;
}) {
  const gt = useGT();
  if (replies.length === 0) return null;
  const showTabHint = canTabInsert ?? predicted !== null;
  const showDismiss = predicted !== null && onDismiss !== undefined;
  return (
    <div
      role="group"
      aria-label={gt("Quick replies")}
      data-chat-composer-quick-replies="true"
      className="group/quick-replies mx-2 mb-0.5 flex min-w-0 items-start gap-1 px-1"
    >
      <ReplyIcon aria-hidden className="mt-2 size-3 shrink-0 text-muted-foreground" />
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1">
        {replies.map((reply) => (
          <QuickReplyButton
            key={reply}
            text={reply}
            predicted={reply === predicted}
            onSend={onSend}
            onEdit={onEdit}
          />
        ))}
      </div>
      {showTabHint || showDismiss ? (
        <div className="flex shrink-0 items-center gap-1 opacity-0 group-hover/quick-replies:opacity-100 group-focus-within/quick-replies:opacity-100 pointer-coarse:opacity-100">
          {showTabHint ? (
            <div className="pointer-coarse:hidden">
              <SharedTooltipTrigger
                render={
                  <Button
                    size="icon-xs"
                    variant="ghost-muted"
                    aria-label={gt("Suggested reply shortcuts")}
                  />
                }
                label={gt("Tab to insert · Esc to dismiss")}
              >
                <KeyboardIcon aria-hidden />
              </SharedTooltipTrigger>
            </div>
          ) : null}
          {showDismiss ? (
            <Button
              size="icon-xs"
              variant="ghost-muted"
              aria-label={gt("Dismiss suggested reply")}
              onClick={onDismiss}
            >
              <XIcon aria-hidden />
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** The countdown text. Mount it keyed by run so each completed run gets a fresh count. */
export function AutoContinueCountdown({
  onElapsed,
  onAbandoned,
}: {
  readonly onElapsed: () => void;
  readonly onAbandoned: () => void;
}) {
  const gt = useGT();
  const [remaining, setRemaining] = useState(AUTO_CONTINUE_DELAY_SECONDS);
  const elapsed = useStableCallback(onElapsed);
  const abandoned = useStableCallback(onAbandoned);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives the once-a-second countdown timer and fires the send when it runs out
  useEffect(() => {
    const startedAt = Date.now();
    let ticked = false;
    const timer = window.setInterval(() => {
      ticked = true;
      const left = AUTO_CONTINUE_DELAY_SECONDS - Math.floor((Date.now() - startedAt) / 1000);
      if (left > 0) {
        setRemaining(left);
        return;
      }
      window.clearInterval(timer);
      elapsed();
    }, 1000);
    return () => {
      window.clearInterval(timer);
      // StrictMode replays effects in development, so only a countdown that ticked counts as shown.
      if (ticked) abandoned();
    };
  }, [elapsed, abandoned]);
  return <span>{gt("Continuing in {seconds} s", { seconds: remaining })}</span>;
}
