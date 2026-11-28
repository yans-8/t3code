import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import * as DateTime from "effect/DateTime";

import { resolveSidebarThreadStatus } from "../Sidebar.logic";

/** Each retitle is one title-model call, so one run asks for at most this many. */
export const TIDY_RETITLE_BATCH_LIMIT = 20;
export const TIDY_IDLE_DAY_CHOICES = [3, 7, 14, 30] as const;
export type TidyIdleDays = (typeof TIDY_IDLE_DAY_CHOICES)[number];
export const DEFAULT_TIDY_IDLE_DAYS: TidyIdleDays = 7;

const DAY_MS = 86_400_000;

type TidyThread = Pick<
  EnvironmentThreadShell,
  | "archivedAt"
  | "deletedAt"
  | "latestRun"
  | "latestUserMessageAt"
  | "titleRegeneration"
  | "updatedAt"
  | "pinnedAt"
  | "snoozedUntil"
  | "runtime"
  | "hasPendingApprovals"
  | "hasPendingUserInput"
  | "pendingSubagentRequest"
  | "pendingGuestMessageCount"
  | "blockedOnThreadWait"
  | "hasActionableProposedPlan"
  | "pendingBackgroundTasks"
> & {
  readonly source: Pick<EnvironmentThreadShell["source"], "titleRenamed" | "lastTitleRegeneration">;
};

function parseMs(value: string | null | undefined): number | null {
  if (value == null) return null;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : ms;
}

/** When the thread last moved: its latest run finishing or the user's latest message. */
export function tidyLastActivityMs(thread: TidyThread): number | null {
  const times = [parseMs(thread.latestRun?.completedAt), parseMs(thread.latestUserMessageAt)];
  const known = times.filter((time) => time !== null);
  return known.length === 0 ? parseMs(thread.updatedAt) : Math.max(...known);
}

/**
 * A thread whose title T3 generated and whose conversation has moved on since. The first
 * title comes from the first message only, so a thread that wandered to a new topic keeps a
 * stale name. A title someone chose (`titleRenamed`) is never offered.
 */
export function isRetitleCandidate(thread: TidyThread): boolean {
  if (thread.archivedAt !== null || thread.deletedAt !== null) return false;
  if (thread.source.titleRenamed === true || thread.titleRegeneration != null) return false;
  const latestMessageMs = parseMs(thread.latestUserMessageAt);
  if (latestMessageMs === null) return false;
  const lastGenerated = thread.source.lastTitleRegeneration;
  if (lastGenerated == null) return true;
  return DateTime.toEpochMillis(lastGenerated.completedAt) < latestMessageMs;
}

/**
 * A thread that looks finished: its latest run completed, nothing waits on the user or the
 * agent, the user has seen the result, and nothing happened for `idleDays`. Pinned and
 * snoozed threads are the user's own choice to keep, so they are never suggested.
 */
export function isArchiveRecommendation(
  thread: TidyThread,
  input: {
    readonly nowMs: number;
    readonly idleDays: number;
    /** The visit watermark, server or local, resolved by the caller. */
    readonly lastVisitedAt: string | undefined;
  },
): boolean {
  if (thread.archivedAt !== null || thread.deletedAt !== null) return false;
  if (thread.pinnedAt != null) return false;
  const snoozedUntilMs = parseMs(thread.snoozedUntil);
  if (snoozedUntilMs !== null && snoozedUntilMs > input.nowMs) return false;
  if (thread.latestRun?.status !== "completed") return false;
  const completedMs = parseMs(thread.latestRun.completedAt);
  if (completedMs === null) return false;
  if (resolveSidebarThreadStatus(thread) !== "ready") return false;
  if (thread.hasActionableProposedPlan || thread.pendingBackgroundTasks.length > 0) return false;
  // Never opened since it finished counts as unread, so it stays.
  const visitedMs = parseMs(input.lastVisitedAt);
  if (visitedMs === null || visitedMs < completedMs) return false;
  const lastActivityMs = tidyLastActivityMs(thread);
  return lastActivityMs !== null && input.nowMs - lastActivityMs >= input.idleDays * DAY_MS;
}

/** Most recently active first, so a capped batch covers what the user touches most. */
export function sortByRecentActivity<T extends TidyThread>(threads: readonly T[]): T[] {
  return threads
    .map((thread) => ({ thread, at: tidyLastActivityMs(thread) ?? 0 }))
    .sort((left, right) => right.at - left.at)
    .map(({ thread }) => thread);
}
