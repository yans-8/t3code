import { useGT } from "gt-react";
import { XIcon } from "lucide-react";

import { Button } from "../ui/button";
import type { ReopenHandoff } from "./reopenHandoff.logic";

/**
 * Where the thread stands, shown once when you return to a run that finished while you were
 * away: what was done, what waits on you, what comes next, and what still runs. Built from the
 * thread's own state, never a model call.
 */
export function ThreadReopenHandoff(props: {
  readonly handoff: ReopenHandoff;
  readonly onDismiss: () => void;
  readonly onOpenReply?: (() => void) | undefined;
}) {
  const gt = useGT();
  const { handoff } = props;
  const waiting = [
    ...(handoff.approvals > 0
      ? [
          gt("{count, plural, one {{count} approval} other {{count} approvals}}", {
            count: handoff.approvals,
          }),
        ]
      : []),
    ...(handoff.questions > 0
      ? [
          gt("{count, plural, one {{count} question} other {{count} questions}}", {
            count: handoff.questions,
          }),
        ]
      : []),
  ];
  const running = [
    ...(handoff.running.run ? [gt("a run", { $context: "something still running" })] : []),
    ...(handoff.running.subagents > 0
      ? [
          gt("{count, plural, one {{count} subagent} other {{count} subagents}}", {
            count: handoff.running.subagents,
          }),
        ]
      : []),
    ...(handoff.running.backgroundTasks > 0
      ? [
          gt("{count, plural, one {{count} background task} other {{count} background tasks}}", {
            count: handoff.running.backgroundTasks,
          }),
        ]
      : []),
  ];
  return (
    <div className="chat-content-lane">
      <section
        data-chat-reopen-handoff="true"
        aria-label={gt("Where this thread stands")}
        className="mx-auto mb-2 flex w-full max-w-(--chat-content-max-width) min-w-0 items-start gap-2 rounded-xl border border-border/70 bg-card p-4"
      >
        <div className="min-w-0 flex-1 space-y-2 text-sm leading-relaxed">
          {waiting.length > 0 && (
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
              <span className="rounded-full bg-warning/15 px-2 py-0.5 text-xs font-semibold text-warning-foreground">
                {gt("Waiting for you")}
              </span>
              <span className="min-w-0 break-words">{waiting.join(" · ")}</span>
            </div>
          )}
          {handoff.next !== null && (
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
              <span className="rounded-full bg-warning/15 px-2 py-0.5 text-xs font-semibold text-warning-foreground">
                {gt("Next", { $context: "next step" })}
              </span>
              <span className="min-w-0 break-words">{handoff.next}</span>
            </div>
          )}
          {handoff.done && handoff.done !== handoff.next && (
            <p className="break-words text-muted-foreground">{handoff.done}</p>
          )}
          {props.onOpenReply && (
            <Button size="xs" variant="ghost-muted" onClick={props.onOpenReply}>
              {gt("Open latest reply")}
            </Button>
          )}
          {running.length > 0 && (
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
              <span className="rounded-full bg-info/15 px-2 py-0.5 text-xs font-semibold text-info-foreground">
                {gt("Working", { $context: "work still in progress" })}
              </span>
              <span className="min-w-0 break-words">{running.join(" · ")}</span>
            </div>
          )}
        </div>
        <Button size="icon-xs" variant="ghost" aria-label={gt("Dismiss")} onClick={props.onDismiss}>
          <XIcon />
        </Button>
      </section>
    </div>
  );
}
