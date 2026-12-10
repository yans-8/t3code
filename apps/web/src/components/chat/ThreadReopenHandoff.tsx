import { useGT, plural, part } from "gt-react";
import { XIcon } from "lucide-react";

import { Button } from "../ui/button";
import type { ReopenHandoff } from "@t3tools/client-runtime/personal/reopen-handoff";

/**
 * What still needs attention when you return to a run that finished while you were away.
 */
export function ThreadReopenHandoff(props: {
  readonly handoff: ReopenHandoff;
  readonly onDismiss: () => void;
  readonly resultDate?: string | undefined;
  readonly replyAlreadyInView?: boolean | undefined;
  readonly onOpenReply?: ((excerpt?: string) => void) | undefined;
}) {
  const gt = useGT();
  const { handoff } = props;
  const waiting = [
    ...(handoff.approvals > 0
      ? [
          gt`${plural({ count: handoff.approvals }, { one: part`${{ count: handoff.approvals }} approval`, other: part`${{ count: handoff.approvals }} approvals` })}`,
        ]
      : []),
    ...(handoff.questions > 0
      ? [
          gt`${plural({ count: handoff.questions }, { one: part`${{ count: handoff.questions }} question`, other: part`${{ count: handoff.questions }} questions` })}`,
        ]
      : []),
  ];
  const running = [
    ...(handoff.running.run ? [gt({ context: "something still running" })`a run`] : []),
    ...(handoff.running.subagents > 0
      ? [
          gt`${plural({ count: handoff.running.subagents }, { one: part`${{ count: handoff.running.subagents }} subagent`, other: part`${{ count: handoff.running.subagents }} subagents` })}`,
        ]
      : []),
    ...(handoff.running.backgroundTasks > 0
      ? [
          gt`${plural({ count: handoff.running.backgroundTasks }, { one: part`${{ count: handoff.running.backgroundTasks }} background task`, other: part`${{ count: handoff.running.backgroundTasks }} background tasks` })}`,
        ]
      : []),
  ];
  const previousResult =
    !props.replyAlreadyInView && props.resultDate && handoff.done && handoff.done !== handoff.next
      ? handoff.done
      : null;
  const nextStep = props.replyAlreadyInView ? null : handoff.next;
  if (!previousResult && waiting.length === 0 && running.length === 0 && nextStep === null)
    return null;

  return (
    <div className="chat-content-lane">
      <section
        data-chat-reopen-handoff="true"
        aria-label={gt`Where this thread stands`}
        className="mx-auto flex w-full min-w-0 max-w-(--chat-content-max-width) items-start gap-2 px-1 pb-2"
      >
        <div className="min-w-0 flex-1 space-y-1 text-xs leading-relaxed">
          {previousResult && (
            <div className="flex flex-wrap items-baseline gap-x-2">
              <span className="font-semibold">
                {gt`Latest reply · ${{ date: props.resultDate }}`}
              </span>
              <span>{previousResult}</span>
              {props.onOpenReply && (
                <Button
                  size="xs"
                  variant="ghost-muted"
                  onClick={() => props.onOpenReply?.(previousResult)}
                >
                  {gt`View source`}
                </Button>
              )}
            </div>
          )}
          {waiting.length > 0 && (
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
              <span className="rounded-full bg-warning/15 px-2 py-0.5 text-xs font-semibold text-warning-foreground">
                {gt`Waiting for you`}
              </span>
              <span className="min-w-0 break-words">{waiting.join(" · ")}</span>
            </div>
          )}
          {nextStep !== null && (
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="rounded-full bg-warning/15 px-2 py-0.5 text-xs font-semibold text-warning-foreground">
                {gt({ context: "next step" })`Next`}
              </span>
              <span className="min-w-0 break-words">{nextStep}</span>
              {props.onOpenReply ? (
                <Button size="xs" variant="ghost-muted" onClick={() => props.onOpenReply?.()}>
                  {gt`Open latest reply`}
                </Button>
              ) : null}
            </div>
          )}
          {running.length > 0 && (
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
              <span className="rounded-full bg-info/15 px-2 py-0.5 text-xs font-semibold text-info-foreground">
                {gt({ context: "work still in progress" })`Working`}
              </span>
              <span className="min-w-0 break-words">{running.join(" · ")}</span>
            </div>
          )}
        </div>
        <Button size="icon-xs" variant="ghost" aria-label={gt`Dismiss`} onClick={props.onDismiss}>
          <XIcon />
        </Button>
      </section>
    </div>
  );
}
