// oxlint-disable effecttsgo/global-date -- the queue reads the wall clock for snoozes, outside an Effect runtime.
import type { OrchestrationV2ProjectedTurnItem, ScopedThreadRef } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { Atom } from "effect/reactivity";
import { msg } from "gt-i18n";

import { scopedThreadKey, scopeThreadRef } from "../environment/index.ts";
import type { EnvironmentThreadShell } from "../state/models.ts";
import { effectiveSnoozed } from "../state/threadSettled.ts";
import { isShownUnderParent } from "../state/threadShell.ts";
import { contextualQuickReplies, isOptionMenu, quickReplySendText } from "./quickReplies.ts";
import type { StuckThread } from "./stuckThreads.ts";

/** The first candidate that parses as a date, in epoch milliseconds; 0 when none does. */
function firstValidTimestampMs(...candidates: ReadonlyArray<string | null | undefined>): number {
  for (const candidate of candidates) {
    if (candidate == null) continue;
    const parsed = Date.parse(candidate);
    if (!Number.isNaN(parsed)) return parsed;
  }
  return 0;
}

export type NeedsYouInput = Pick<
  EnvironmentThreadShell,
  | "hasPendingApprovals"
  | "hasPendingUserInput"
  | "pendingSubagentRequest"
  | "pendingGuestMessageCount"
  | "runtime"
  | "hasActionableProposedPlan"
  | "interactionMode"
  | "latestRun"
  | "source"
>;

// The same rule as the web client's `isLatestRunSettled`: the latest run ended and no run is active.
function latestRunSettled(thread: Pick<NeedsYouInput, "latestRun" | "runtime">): boolean {
  const run = thread.latestRun;
  if (run === null) return false;
  if (
    run.status === "preparing" ||
    run.status === "queued" ||
    run.status === "starting" ||
    run.status === "running" ||
    run.status === "waiting"
  )
    return false;
  return thread.runtime?.activeRunId !== run.runId;
}

/**
 * What the user must do for a thread to move on, as a `msg()` string, or null when the thread is
 * not waiting on the user. Feeds Needs you on every client; stuck threads add their own reason.
 */
export function resolveNeedsYouReason(thread: NeedsYouInput): string | null {
  const request = thread.source.pendingRuntimeRequest;
  if (thread.hasPendingApprovals) {
    switch (request?.kind) {
      case "command":
        return msg("Approve a command");
      case "file-change":
        return msg("Approve file changes");
      case "file-read":
        return msg("Approve a file read");
      case "mcp-elicitation":
        return msg("Answer a tool's request");
      case "permission":
        return msg("Grant a permission");
      default:
        return msg("Approve a request");
    }
  }
  if (thread.hasPendingUserInput) {
    return request?.userOnly === true ? msg("Sign in or enter a secret") : msg("Answer a question");
  }
  if (thread.pendingSubagentRequest === "approval") return msg("Approve a subagent's request");
  if (thread.pendingSubagentRequest === "user_input") return msg("Answer a subagent's question");
  if ((thread.pendingGuestMessageCount ?? 0) > 0) return msg("Review a guest message");
  if (
    thread.interactionMode === "plan" &&
    thread.hasActionableProposedPlan &&
    latestRunSettled(thread)
  ) {
    return msg("Review the plan");
  }
  return null;
}

export interface NeedsYouEntry {
  readonly key: string;
  readonly ref: ScopedThreadRef;
  /** When the thread started waiting on the user, in epoch milliseconds. */
  readonly sinceMs: number;
  readonly reviewCompletion?: true;
  readonly heldReason?: string;
}

type NeedsYouThread = NeedsYouInput & Pick<EnvironmentThreadShell, "updatedAt">;

/** Its open request's start, else its last activity: guest messages, plans and subagents carry no time. */
export function needsYouSinceMs(thread: NeedsYouThread): number {
  const request = thread.source.pendingRuntimeRequest;
  return request
    ? DateTime.toEpochMillis(request.createdAt)
    : firstValidTimestampMs(thread.updatedAt);
}

/** Oldest wait first; the key breaks ties so every client orders alike. */
export function orderNeedsYouQueue(entries: ReadonlyArray<NeedsYouEntry>): NeedsYouEntry[] {
  return [...entries].sort(
    (left, right) => left.sinceMs - right.sinceMs || left.key.localeCompare(right.key),
  );
}

/** The thread after the open one, wrapping to the oldest; null when no other thread needs the user. */
export function resolveNextNeedsYou<T extends Pick<NeedsYouEntry, "key">>(
  queue: ReadonlyArray<T>,
  currentKey: string | null,
): T | null {
  if (!queue.some((entry) => entry.key !== currentKey)) return null;
  const index = queue.findIndex((entry) => entry.key === currentKey);
  return queue[index + 1] ?? queue[0] ?? null;
}

/** How many threads other than the open one wait on the user. */
export function countOtherNeedsYou(
  queue: ReadonlyArray<Pick<NeedsYouEntry, "key">>,
  currentKey: string | null,
): number {
  return queue.filter((entry) => entry.key !== currentKey).length;
}

/**
 * Whether a Next session advances: the thread it opened is still open and stopped waiting on the
 * user. Navigating elsewhere ends the session, which `resolveNextNeedsYouSessionAfterRoute` decides.
 */
export function shouldAdvanceNextNeedsYou(input: {
  readonly sessionKey: string | null;
  readonly openKey: string | null;
  readonly queue: ReadonlyArray<Pick<NeedsYouEntry, "key">>;
}): boolean {
  return (
    input.sessionKey !== null &&
    input.openKey === input.sessionKey &&
    !input.queue.some((entry) => entry.key === input.sessionKey)
  );
}

/** A session survives only arriving at its own thread; any other route was the user's choice. */
export function resolveNextNeedsYouSessionAfterRoute(
  sessionKey: string | null,
  openKey: string | null,
): string | null {
  return sessionKey !== null && openKey === sessionKey ? sessionKey : null;
}

/**
 * Every listed thread that waits on the user or is stuck, oldest wait first. Archived, settled,
 * snoozed and nested threads (subagents, tasks shown under their parent) are left out.
 */
export function listNeedsYouThreads(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  delegatedUnderParent: ReadonlySet<string>,
  now: string,
  stuck: ReadonlyMap<string, StuckThread>,
  includeCompletions = false,
  holds?: ReadonlyMap<string, { readonly reason: string; readonly sinceMs: number }>,
): NeedsYouEntry[] {
  const entries: NeedsYouEntry[] = [];
  for (const thread of threads) {
    const ref = scopeThreadRef(thread.environmentId, thread.id);
    if (thread.archivedAt !== null || isShownUnderParent(ref, thread.lineage, delegatedUnderParent))
      continue;
    if (thread.settledOverride === "settled" || effectiveSnoozed(thread, { now })) continue;
    const key = scopedThreadKey(ref);
    const stuckRun = stuck.get(key);
    const hold = holds?.get(key);
    if (hold) {
      entries.push({ key, ref, sinceMs: hold.sinceMs, heldReason: hold.reason });
    } else if (resolveNeedsYouReason(thread) !== null || stuckRun !== undefined) {
      entries.push({ key, ref, sinceMs: stuckRun?.lastEventAt ?? needsYouSinceMs(thread) });
    } else if (
      includeCompletions &&
      thread.lastVisitedAt !== undefined &&
      thread.latestRun?.status === "completed" &&
      latestRunSettled(thread)
    ) {
      const completedMs = firstValidTimestampMs(thread.latestRun.completedAt);
      if (completedMs > firstValidTimestampMs(thread.lastVisitedAt)) {
        entries.push({ key, ref, sinceMs: completedMs, reviewCompletion: true });
      }
    }
  }
  return orderNeedsYouQueue(entries);
}

/** A thread that is still running and not waiting on the user. */
export interface StillWorkingEntry {
  readonly key: string;
  readonly ref: ScopedThreadRef;
  /** When the current work started: the latest user message, else the last update. */
  readonly sinceMs: number;
}

/**
 * Listed threads whose run is still active and that are not already in Needs you, newest first.
 * Archived, snoozed and nested threads are left out, as in Needs you.
 */
export function listStillWorkingThreads(
  activeThreads: ReadonlyArray<EnvironmentThreadShell>,
  delegatedUnderParent: ReadonlySet<string>,
  needsYouKeys: ReadonlySet<string>,
  now: string,
): StillWorkingEntry[] {
  const entries: StillWorkingEntry[] = [];
  for (const thread of activeThreads) {
    const ref = scopeThreadRef(thread.environmentId, thread.id);
    if (thread.archivedAt !== null || isShownUnderParent(ref, thread.lineage, delegatedUnderParent))
      continue;
    if (effectiveSnoozed(thread, { now })) continue;
    const key = scopedThreadKey(ref);
    if (needsYouKeys.has(key)) continue;
    entries.push({
      key,
      ref,
      sinceMs: firstValidTimestampMs(thread.latestUserMessageAt, thread.updatedAt),
    });
  }
  return entries.sort((a, b) => b.sinceMs - a.sinceMs);
}

/** Earliest future `snoozedUntil` timestamp in epoch ms across active threads, or null. */
export function nextNeedsYouSnoozeWakeMs(
  threads: ReadonlyArray<
    Pick<EnvironmentThreadShell, "archivedAt" | "settledOverride" | "snoozedUntil">
  >,
  nowMs: number,
): number | null {
  let earliest: number | null = null;
  for (const thread of threads) {
    if (thread.archivedAt !== null || thread.settledOverride === "settled") continue;
    if (!thread.snoozedUntil) continue;
    const wakeMs = Date.parse(thread.snoozedUntil);
    if (Number.isNaN(wakeMs) || wakeMs <= nowMs) continue;
    if (earliest === null || wakeMs < earliest) earliest = wakeMs;
  }
  return earliest;
}

/**
 * The threads Next visits, oldest first, recomputed when the shells or the stuck set change.
 * Kept by identity while the keys and order hold, so readers re-render only on a real change.
 */
export function createNeedsYouQueueAtom(input: {
  readonly threadShellsAtom: Atom.Atom<ReadonlyArray<EnvironmentThreadShell>>;
  readonly delegatedUnderParentAtom: Atom.Atom<ReadonlySet<string>>;
  readonly stuckThreadsAtom: Atom.Atom<ReadonlyMap<string, StuckThread>>;
  /** Optional revision/tick atom bumped when a snooze expires so the queue recomputes. */
  readonly clockAtom?: Atom.Atom<number>;
  readonly includeCompletions?: boolean;
  readonly holdsAtom?: Atom.Atom<
    ReadonlyMap<string, { readonly reason: string; readonly sinceMs: number }>
  >;
}): Atom.Atom<ReadonlyArray<NeedsYouEntry>> {
  let previous: ReadonlyArray<NeedsYouEntry> = [];
  return Atom.make((get): ReadonlyArray<NeedsYouEntry> => {
    if (input.clockAtom !== undefined) get(input.clockAtom);
    const next = listNeedsYouThreads(
      get(input.threadShellsAtom),
      get(input.delegatedUnderParentAtom),
      new Date().toISOString(),
      get(input.stuckThreadsAtom),
      input.includeCompletions,
      input.holdsAtom && get(input.holdsAtom),
    );
    if (
      next.length === previous.length &&
      next.every(
        (entry, index) =>
          entry.key === previous[index]?.key &&
          entry.sinceMs === previous[index]?.sinceMs &&
          entry.heldReason === previous[index]?.heldReason &&
          entry.reviewCompletion === previous[index]?.reviewCompletion,
      )
    ) {
      return previous;
    }
    previous = next;
    return next;
  }).pipe(Atom.withLabel("next-needs-you-queue"));
}

/**
 * Next and its auto-advance, without a router: the client reports the open thread and queue
 * changes, and supplies how to read a fresh queue, open a thread and say nothing else waits.
 */
export function createNextNeedsYouSession(input: {
  /** A fresh queue, so a snooze that just ended counts. */
  readonly readQueue: () => ReadonlyArray<NeedsYouEntry>;
  readonly open: (entry: NeedsYouEntry) => void;
  readonly onNothingElse: (reason: "manual" | "auto") => void;
  readonly autoAdvance: () => boolean;
  /** Optional pause before auto-advancing, so the user sees their action land first. */
  readonly autoAdvanceDelayMs?: number;
  /** Called right as an auto-advance opens the next entry (not on manual Next). */
  readonly onAutoAdvance?: (entry: NeedsYouEntry) => void;
  readonly initialOpenKey?: string | null;
}) {
  let sessionKey: string | null = null;
  let openKey: string | null = input.initialOpenKey ?? null;
  let pendingAdvance: ReturnType<typeof setTimeout> | null = null;

  const cancelPendingAdvance = () => {
    if (pendingAdvance !== null) {
      clearTimeout(pendingAdvance);
      pendingAdvance = null;
    }
  };

  const advance = (reason: "manual" | "auto") => {
    cancelPendingAdvance();
    const next = resolveNextNeedsYou(input.readQueue(), openKey);
    if (next === null) {
      sessionKey = null;
      input.onNothingElse(reason);
      return;
    }
    sessionKey = next.reviewCompletion ? null : next.key;
    if (reason === "auto") input.onAutoAdvance?.(next);
    input.open(next);
  };

  const goNext = () => advance("manual");

  return {
    goNext,
    /** Opens one entry of the queue as a Next session, so acting there moves on to the next. */
    openEntry: (entry: NeedsYouEntry) => {
      cancelPendingAdvance();
      sessionKey = entry.reviewCompletion ? null : entry.key;
      input.open(entry);
    },
    /** The client's queue changed; advances when the thread Next opened stopped needing the user. */
    queueChanged: (queue: ReadonlyArray<Pick<NeedsYouEntry, "key">>) => {
      if (!shouldAdvanceNextNeedsYou({ sessionKey, openKey, queue })) {
        if (
          pendingAdvance !== null &&
          openKey !== null &&
          queue.some((entry) => entry.key === openKey)
        ) {
          cancelPendingAdvance();
        }
        return;
      }
      if (!input.autoAdvance()) {
        cancelPendingAdvance();
        sessionKey = null;
        return;
      }
      const delayMs = input.autoAdvanceDelayMs ?? 0;
      if (delayMs <= 0) {
        advance("auto");
        return;
      }
      if (pendingAdvance !== null) return;
      const expectedKey = sessionKey;
      // oxlint-disable-next-line effecttsgo/global-timers -- Runs outside an Effect runtime.
      pendingAdvance = setTimeout(() => {
        pendingAdvance = null;
        if (sessionKey !== expectedKey || openKey !== expectedKey) return;
        advance("auto");
      }, delayMs);
    },
    /** The open thread changed (null when none is open). */
    openKeyChanged: (next: string | null) => {
      if (next === openKey) return;
      cancelPendingAdvance();
      openKey = next;
      sessionKey = resolveNextNeedsYouSessionAfterRoute(sessionKey, openKey);
    },
    openKey: () => openKey,
    dispose: cancelPendingAdvance,
  };
}

/** A tab badge for the Needs you count: none at zero, "9+" past nine so it stays one size. */
export function formatNeedsYouBadge(count: number): string | null {
  if (count <= 0) return null;
  return count > 9 ? "9+" : String(count);
}

/** One answer button: what it says and what tapping it sends as the user's reply. */
export interface NeedsYouAnswer {
  readonly label: string;
  readonly sendText: string;
}

type AwaitingReplyThread = Pick<
  EnvironmentThreadShell,
  | "latestRun"
  | "runtime"
  | "hasPendingApprovals"
  | "hasPendingUserInput"
  | "pendingSubagentRequest"
  | "pendingBackgroundTasks"
  | "latestUserMessageAt"
>;

/**
 * True when the thread's last run finished and nothing has been sent since: the agent's latest
 * reply is the last word, so a typed answer is what moves it on. Open requests, background work
 * and a message sent after the run ended all mean it is not waiting on a reply.
 */
export function isAwaitingReply(thread: AwaitingReplyThread): boolean {
  const run = thread.latestRun;
  if (run?.status !== "completed" || !latestRunSettled(thread)) return false;
  if (thread.hasPendingApprovals || thread.hasPendingUserInput) return false;
  if (thread.pendingSubagentRequest !== null && thread.pendingSubagentRequest !== undefined)
    return false;
  if (thread.pendingBackgroundTasks.length > 0) return false;
  const sentMs = firstValidTimestampMs(thread.latestUserMessageAt);
  const completedMs = firstValidTimestampMs(run.completedAt);
  return !(sentMs > 0 && completedMs > 0 && sentMs > completedMs);
}

/**
 * The answers an agent's reply already offers, as buttons. Rules only, the same ones the
 * composer's quick replies use: a numbered or lettered menu the reply asks you to pick from, a
 * short "A or B?" choice, a yes/no question, or an offer to go ahead. Anything else, including a
 * finished report, an open "what/which/how" question or an email card, gets no buttons.
 */
export function needsYouAnswers(replyText: string | null): ReadonlyArray<NeedsYouAnswer> {
  if (replyText === null || replyText.trim().length === 0) return [];
  const labels = contextualQuickReplies({
    lastAssistantText: replyText,
    threadState: { running: false, queuedRuns: 0, backgroundTasks: 0, pendingRequest: false },
    predicted: null,
    fallback: "none",
  });
  return labels.map((label) => ({ label, sendText: quickReplySendText(label) }));
}

/** True when the reply's answers come from a numbered or lettered menu the reply itself shows. */
export function needsYouAnswersAreMenu(replyText: string | null): boolean {
  return replyText !== null && isOptionMenu(replyText);
}

const FENCED_BLOCK = /```[\s\S]*?(?:```|$)/g;
const LIST_MARKER = /^\s*(?:[-*+]\s+|\d{1,2}[.)]\s+|[A-D][.)]\s+|>\s*|#{1,6}\s+)/;
const MAX_QUESTION_LENGTH = 280;

function plainMarkdown(line: string): string {
  return line
    .replace(LIST_MARKER, "")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__|\*|`)/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function clip(text: string): string {
  return text.length <= MAX_QUESTION_LENGTH
    ? text
    : `${text.slice(0, MAX_QUESTION_LENGTH - 1).trimEnd()}\u2026`;
}

/**
 * What the agent is asking, in its own words, for the Needs you card: the last sentence that ends
 * in a question mark, else the reply's final paragraph. Markdown marks and code blocks are
 * dropped; null when the reply has no prose.
 */
export function needsYouQuestionText(replyText: string | null): string | null {
  if (replyText === null) return null;
  const paragraphs = replyText
    .replace(FENCED_BLOCK, "\n\n")
    .split(/\n\s*\n/)
    .map((paragraph) =>
      paragraph
        .split("\n")
        .map(plainMarkdown)
        .filter((line) => line.length > 0 && !/^[-|:\s]+$/.test(line))
        .join(" "),
    )
    .filter((paragraph) => /\p{L}/u.test(paragraph));
  for (let index = paragraphs.length - 1; index >= 0; index -= 1) {
    const sentences = paragraphs[index]!.split(/(?<=[.!?])\s+/);
    for (let at = sentences.length - 1; at >= 0; at -= 1) {
      const sentence = sentences[at]!.replace(/[\s"')\]\u201d]+$/u, "");
      if (sentence.endsWith("?")) return clip(sentences[at]!.trim());
    }
  }
  const last = paragraphs[paragraphs.length - 1];
  return last === undefined ? null : clip(last);
}

/** The fields of a structured question the Needs you card can answer in one tap. */
export interface NeedsYouStructuredQuestion {
  readonly id: string;
  readonly question: string;
  readonly options: ReadonlyArray<{ readonly label: string; readonly value?: string | undefined }>;
  readonly multiSelect?: boolean | undefined;
}

/**
 * A pending structured question the card can answer with one tap: a single question, single
 * choice, with two to four options, on a request the provider still listens to. Anything more
 * (several questions, multi-select, free text only) needs the thread's own form, so null.
 */
export function oneTapStructuredQuestion<Q extends NeedsYouStructuredQuestion>(request: {
  readonly questions: ReadonlyArray<Q>;
  readonly responseCapability: string;
}): Q | null {
  if (request.responseCapability !== "live" || request.questions.length !== 1) return null;
  const question = request.questions[0]!;
  if (question.multiSelect === true) return null;
  if (question.options.length < 2 || question.options.length > 4) return null;
  return question;
}

/**
 * The id of the thread's latest final assistant reply, or null when a user message came after it
 * or none exists. Answer buttons sit only under this reply.
 */
export function latestReplyItemId(
  items: ReadonlyArray<Pick<OrchestrationV2ProjectedTurnItem, "item">>,
): string | null {
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index]?.item;
    if (item === undefined) continue;
    if (item.type === "user_message") return null;
    if (item.type !== "assistant_message" || item.phase === "commentary" || item.delivery) continue;
    return item.id;
  }
  return null;
}
