import { useGT } from "gt-react";
import { XIcon } from "lucide-react";

import { Button } from "../ui/button";
import type { ReopenHandoff } from "@t3tools/client-runtime/personal/reopen-handoff";

/**
 * Where the thread stands, shown once when you return to a run that finished while you were
 * away: what was done, what waits on you, what comes next, and what still runs. Built from the
 * thread's own state, never a model call.
 */
export function ThreadReopenHandoff(props: {
  readonly handoff: ReopenHandoff;
  readonly onDismiss: () => void;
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
    ...(handoff.queued > 0
      ? [
          gt("{count, plural, one {{count} queued message} other {{count} queued messages}}", {
            count: handoff.queued,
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
        className="mx-auto mb-2 flex w-full max-w-(--chat-content-max-width) min-w-0 items-start gap-2 rounded-xl border border-border/70 bg-muted/30 px-3 py-2 text-xs"
      >
        <dl className="grid min-w-0 flex-1 grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5">
          {handoff.done !== null ? (
            <>
              <dt className="text-muted-foreground">{gt("Done", { $context: "work finished" })}</dt>
              <dd className="min-w-0 truncate text-foreground">{handoff.done}</dd>
            </>
          ) : null}
          <dt className="text-muted-foreground">
            {gt("Waiting", { $context: "work waiting on the user" })}
          </dt>
          <dd className="min-w-0 truncate text-foreground">
            {waiting.length > 0 ? waiting.join(" · ") : gt("Nothing waits on you")}
          </dd>
          {handoff.next !== null ? (
            <>
              <dt className="text-muted-foreground">{gt("Next", { $context: "next step" })}</dt>
              <dd className="min-w-0 truncate text-foreground">{handoff.next}</dd>
            </>
          ) : null}
          <dt className="text-muted-foreground">
            {gt("Running", { $context: "work still in progress" })}
          </dt>
          <dd className="min-w-0 truncate text-muted-foreground">
            {running.length > 0 ? running.join(" · ") : gt("Nothing is running")}
          </dd>
        </dl>
        <Button size="icon-xs" variant="ghost" aria-label={gt("Dismiss")} onClick={props.onDismiss}>
          <XIcon />
        </Button>
      </section>
    </div>
  );
}
