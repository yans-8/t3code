import { useGT } from "gt-react";
import { KeyboardIcon, ReplyIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { useStableCallback } from "~/hooks/useStableCallback";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { ComposerBanner } from "./ComposerBanner";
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
      variant="outline"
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
  onSend,
  onEdit,
}: QuickReplyHandlers & {
  readonly replies: ReadonlyArray<string>;
  readonly predicted: string | null;
}) {
  const gt = useGT();
  if (replies.length === 0) return null;
  return (
    <ComposerBanner.Attachment data-composer-banner-stack="true">
      <ComposerBanner.Root density="comfortable" data-chat-composer-quick-replies="true">
        <ComposerBanner.Row role="group" aria-label={gt("Quick replies")}>
          <ComposerBanner.Icon className="h-(--composer-banner-icon-column) self-start">
            <ReplyIcon />
          </ComposerBanner.Icon>
          <ComposerBanner.Content className="flex-wrap py-0.5">
            {replies.map((reply) => (
              <QuickReplyButton
                key={reply}
                text={reply}
                predicted={reply === predicted}
                onSend={onSend}
                onEdit={onEdit}
              />
            ))}
          </ComposerBanner.Content>
          {predicted === null ? null : (
            <ComposerBanner.Actions className="self-start pe-1 pointer-coarse:hidden">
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
            </ComposerBanner.Actions>
          )}
        </ComposerBanner.Row>
      </ComposerBanner.Root>
    </ComposerBanner.Attachment>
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
