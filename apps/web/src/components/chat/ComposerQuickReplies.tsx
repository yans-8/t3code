import { useGT } from "gt-react";
import { useEffect, useState } from "react";

import { useStableCallback } from "~/hooks/useStableCallback";
import { Kbd } from "../ui/kbd";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { AUTO_CONTINUE_DELAY_SECONDS } from "./quickReplies.logic";

/**
 * Suffix for the composer's faded first choice: its Tab hint, then the other choices as links
 * (click sends, Shift-click edits). The placeholder ignores pointer events, so controls opt back in.
 */
export function ComposerInlineChoices({
  choices,
  onInsert,
  onSend,
  onEdit,
}: {
  readonly choices: ReadonlyArray<string>;
  readonly onInsert: () => void;
  readonly onSend: (text: string) => void;
  readonly onEdit: (text: string) => void;
}) {
  const gt = useGT();
  const others = choices.slice(1);
  return (
    <span data-chat-composer-inline-choices="true">
      <SharedTooltipTrigger
        render={
          <button
            type="button"
            tabIndex={-1}
            aria-label={gt`Insert suggested reply`}
            className="pointer-events-auto ms-2 inline-flex cursor-pointer -my-1 rounded align-middle pointer-coarse:hidden [&:hover_kbd]:text-foreground"
            onPointerDown={(event) => event.preventDefault()}
            onClick={onInsert}
          />
        }
        label={
          others.length > 0
            ? gt`Tab to insert, Tab again for the next option · Esc to dismiss`
            : gt`Tab to insert · Esc to dismiss`
        }
      >
        <Kbd dir="ltr" variant="outline">
          ⇥ Tab
        </Kbd>
      </SharedTooltipTrigger>
      {others.length > 0 ? (
        <span className="ms-2 text-muted-foreground/70">
          {gt({ context: "between the faded suggested reply and the other choices" })`or`}
        </span>
      ) : null}
      {others.map((choice, index) => (
        <span key={choice}>
          {index > 0 ? (
            <span aria-hidden="true" className="mx-1 text-muted-foreground/50">
              ·
            </span>
          ) : (
            " "
          )}
          <button
            type="button"
            tabIndex={-1}
            aria-label={gt`Send reply: ${{ reply: choice }}`}
            className="pointer-events-auto cursor-pointer rounded text-muted-foreground underline decoration-muted-foreground/30 underline-offset-2 hover:text-foreground hover:decoration-foreground/50"
            onPointerDown={(event) => event.preventDefault()}
            onClick={(event) => {
              if (event.shiftKey) onEdit(choice);
              else onSend(choice);
            }}
          >
            {choice}
          </button>
        </span>
      ))}
    </span>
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
  return <span>{gt`Continuing in ${{ seconds: remaining }} s`}</span>;
}
