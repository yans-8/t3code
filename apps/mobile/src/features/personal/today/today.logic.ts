import type { EndOfDayReason, EndOfDayRow } from "@t3tools/client-runtime/personal/end-of-day";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { recordingIdOfThread } from "@t3tools/contracts";
import { msg } from "gt-react-native";

import { m, type MessageResolver } from "../../../i18n/messages";

/** What waits on the user or others, in the user's words; null for a plain finished row. */
export function endOfDayReasonLabel(
  reason: EndOfDayReason,
  resolve: MessageResolver = m,
): string | null {
  switch (reason.kind) {
    case "finished":
      return null;
    case "approval":
      return resolve(msg("Needs approval"));
    case "subagentApproval":
      return resolve(msg("A subagent needs approval"));
    case "input":
      return resolve(msg("Has a question for you"));
    case "subagentInput":
      return resolve(msg("A subagent has a question for you"));
    case "guest":
      return resolve(
        msg(
          "{count, plural, one {{count} guest message to review} other {{count} guest messages to review}}",
          { count: reason.count },
        ),
      );
    case "planReady":
      return resolve(msg("Plan ready for review"));
    case "failed":
      return resolve(msg("Run failed"));
    case "running":
      return resolve(msg("Running", { $context: "a thread's turn is in progress" }));
    case "waitingOnThread":
      return resolve(msg("Waiting on another thread"));
    case "backgroundWork":
      return resolve(msg("Waiting on background work"));
    case "usageLimit":
      return resolve(msg("Waiting for the usage limit to reset"));
    case "snoozed":
      return resolve(msg("Wakes from snooze"));
    case "scheduledTask":
      return resolve(msg("Scheduled task runs"));
  }
}

const UPCOMING_REASONS: ReadonlySet<EndOfDayReason["kind"]> = new Set([
  "usageLimit",
  "snoozed",
  "scheduledTask",
]);

/** Rows whose time is still ahead: they show a clock time, not "5m ago". */
export function isUpcomingEndOfDayRow(row: Pick<EndOfDayRow, "reason">): boolean {
  return UPCOMING_REASONS.has(row.reason.kind);
}

/** The reason and the row's own line, joined; null when neither says anything. */
export function endOfDayRowDetail(
  row: Pick<EndOfDayRow, "reason" | "line">,
  resolve: MessageResolver = m,
): string | null {
  const parts = [endOfDayReasonLabel(row.reason, resolve), row.line].filter(
    (part): part is string => part !== null && part !== "",
  );
  return parts.length === 0 ? null : parts.join(" · ");
}

/** A time ahead of now: the clock time today, else the weekday or date with it. */
export function formatUpcomingTime(at: string, nowMs: number, locale: string): string {
  const atMs = Date.parse(at);
  if (Number.isNaN(atMs)) return at;
  const date = new Date(atMs);
  const now = new Date(nowMs);
  const time = date.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });
  if (date.toDateString() === now.toDateString()) return time;
  const day = date.toLocaleDateString(locale, { weekday: "short" });
  return `${day} ${time}`;
}

export interface RecordingAwaitingFollowUp {
  readonly thread: EnvironmentThreadShell;
  readonly recordingId: string;
}

/**
 * Recording threads nobody has written in yet: the import opened them without an agent turn,
 * so they wait for Draft follow-up or Dismiss. Newest first.
 */
export function recordingsAwaitingFollowUp(
  threads: ReadonlyArray<EnvironmentThreadShell>,
): ReadonlyArray<RecordingAwaitingFollowUp> {
  return threads
    .flatMap((thread): RecordingAwaitingFollowUp[] => {
      if (thread.archivedAt !== null || thread.deletedAt !== null) return [];
      if (thread.latestRun !== null || thread.latestUserMessageAt !== null) return [];
      const recordingId = recordingIdOfThread(thread.source);
      return recordingId === null ? [] : [{ thread, recordingId }];
    })
    .sort((left, right) => right.thread.createdAt.localeCompare(left.thread.createdAt));
}

/** How often focusing Today may ask one host to import recordings. */
export const RECORDINGS_IMPORT_INTERVAL_MS = 10 * 60 * 1000;

/**
 * Whether an import for `key` is due, and records it as started when it is. A changed command
 * or project is a new key, so it imports right away.
 */
export function claimRecordingsImport(
  lastImportAt: Map<string, number>,
  key: string,
  nowMs: number,
): boolean {
  const last = lastImportAt.get(key);
  if (last !== undefined && nowMs - last < RECORDINGS_IMPORT_INTERVAL_MS) return false;
  lastImportAt.set(key, nowMs);
  return true;
}

/** Toggles `key` in a set without mutating it. */
export function toggledKey(set: ReadonlySet<string>, key: string): ReadonlySet<string> {
  const next = new Set(set);
  if (!next.delete(key)) next.add(key);
  return next;
}
