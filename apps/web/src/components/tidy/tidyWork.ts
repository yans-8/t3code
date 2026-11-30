import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { isListedThreadLineage, type OrchestrationV2ThreadProjection } from "@t3tools/contracts";
import { msg } from "gt-react";

import { resolveNeedsYouReason, resolveSidebarThreadStatus } from "../Sidebar.logic";

export function canReviewTidyWork(thread: EnvironmentThreadShell) {
  return (
    thread.archivedAt === null &&
    thread.deletedAt === null &&
    thread.settledOverride !== "settled" &&
    isListedThreadLineage(thread.lineage) &&
    !thread.delegatedFrom &&
    !thread.workflowRun
  );
}

export function tidyWorkBlocker(thread: EnvironmentThreadShell, now: number) {
  if (!canReviewTidyWork(thread)) return msg("Thread is no longer open");
  const needsYou = resolveNeedsYouReason(thread);
  if (needsYou) return needsYou;
  if (
    resolveSidebarThreadStatus(thread) !== "ready" ||
    thread.pendingBackgroundTasks.length ||
    thread.hasActionableProposedPlan ||
    (thread.latestRun &&
      ["preparing", "queued", "starting", "running", "waiting"].includes(thread.latestRun.status))
  )
    return msg("Work or a decision is still in progress");
  if (thread.pinnedAt || (thread.snoozedUntil && Date.parse(thread.snoozedUntil) > now)) {
    return msg("Pinned or snoozed");
  }
  if (
    thread.source.tags?.some((tag) => tag === "session-coordinator" || tag.startsWith("session:"))
  ) {
    return msg("Review with its session");
  }
  return null;
}

const workTypes = [
  {
    kind: "operations",
    label: msg("Live communications"),
    match: /\b(email|inbox|superhuman|linkedin|seller|checkout|calendar|reply to)\b/i,
  },
  {
    kind: "deep build",
    label: msg("Technical design or integration"),
    match: /\b(architecture|migration|cross-system|concurrency|integration|design pass)\b/i,
  },
  {
    kind: "build",
    label: msg("Implementation or analysis"),
    match:
      /\b(fix|debug|build|implement|test|audit|reconcil\w*|calculat\w*|shipping|rate\w*|cost\w*|benchmark\w*|keepers?|bursts? or previews?)\b/i,
  },
  {
    kind: "quick",
    label: msg("Lookup or routine follow-up"),
    match: /\b(find|look up|recommend\w*|check|compare|summariz\w*)\b/i,
  },
] as const;

type ReviewMessage = Pick<
  OrchestrationV2ThreadProjection["messages"][number],
  "role" | "runId" | "streaming" | "text"
>;

export function assessTidyWork(
  thread: Pick<EnvironmentThreadShell, "latestRun">,
  messages: readonly ReviewMessage[],
) {
  const run = thread.latestRun;
  const request =
    messages.findLast((item) => item.role === "user" && item.text.trim())?.text.trim() ?? "";
  const result =
    run &&
    messages
      .findLast(
        (item) =>
          item.role === "assistant" &&
          item.runId === run.runId &&
          !item.streaming &&
          item.text.trim(),
      )
      ?.text.trim();
  if (!request || !result) return null;

  const work =
    workTypes.find(({ match }) => match.test(request.slice(0, 2400))) ??
    workTypes.find(({ match }) => match.test(result.slice(0, 2400)));
  const outcome = result.replaceAll("**", "").replaceAll("’", "'");
  const waiting = outcome
    .split(/\n\n|(?<=[.!?])\s+/)
    .reverse()
    .find((line) =>
      /\b(waiting (?:on|for)|await(?:s|ing)|pending (?:approval|review|confirmation|moderation)|needs? (?:your|their) (?:approval|confirmation)|(?:for|before) your approval|without (?:a|the) (?:reply|confirmation)|don't see (?:a|any) (?:later )?reply|left everything in place|requires a reboot|remains? open|still (?:open|on hold|blocked))\b/i.test(
        line,
      ),
    );
  const open =
    /\b(next work is mine|(?:still|remains?) incomplete|still needs? (?:a|to)|before we can|we (?:need|still have) to|open cases|untested|(?:once|until) we)\b/i.test(
      outcome,
    );
  const delivered =
    /(?:^|[.!?\n]\s*)(?:I )?(?:added|created|verified|confirmed|fixed|implemented|deployed|shipped|installed|updated|resolved|completed|done|saved|sent|scheduled|unarchived|you're welcome)\b/i.test(
      outcome,
    ) ||
    (/\b(?:show|see)\b.{0,50}\btable\b/i.test(request) && /^\|.+\|$/m.test(outcome));
  const complete = !open && run.status === "completed" && delivered;
  const durable =
    /\b(decision|takeaways?|lessons?|operating model|evaluation criteria)\b/i.test(request) &&
    !/\b(?:saved|recorded|wrote|documented|updated)\b.{0,80}\b(?:notes|context|runbook|instructions)\b/i.test(
      outcome,
    );
  const evidence = (waiting ?? outcome).replace(/\s+/g, " ").slice(0, 250);
  return {
    kind: work?.kind,
    work: work?.label ?? msg("Other work"),
    status: waiting ? "waiting" : complete ? (durable ? "save" : "done") : open ? "open" : "review",
    evidence,
  } as const;
}
