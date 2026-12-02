import {
  dayStartAt,
  type EndOfDayReason,
  type EndOfDayRow,
} from "@t3tools/client-runtime/personal/end-of-day";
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

/** True between midnight and `dayStartHour` when the current work day began yesterday. */
export function isDayStartOnPreviousCalendarDay(nowMs: number, dayStartHour: number): boolean {
  const start = new Date(dayStartAt(nowMs, dayStartHour));
  const now = new Date(nowMs);
  return start.toDateString() !== now.toDateString();
}

// toLocale*String builds a new Intl formatter per call; summary rows format one each.
const clockTimeFormats = new Map<string, Intl.DateTimeFormat>();
const weekdayFormats = new Map<string, Intl.DateTimeFormat>();

function cachedFormat(
  cache: Map<string, Intl.DateTimeFormat>,
  locale: string,
  options: Intl.DateTimeFormatOptions,
): Intl.DateTimeFormat {
  let format = cache.get(locale);
  if (format === undefined) {
    format = new Intl.DateTimeFormat(locale, options);
    cache.set(locale, format);
  }
  return format;
}

/** "3:45 PM" in `locale`. */
export function formatClockTime(date: Date, locale: string): string {
  return cachedFormat(clockTimeFormats, locale, { hour: "numeric", minute: "2-digit" }).format(
    date,
  );
}

/** A time ahead of now: the clock time today, else the weekday or date with it. */
export function formatUpcomingTime(at: string, nowMs: number, locale: string): string {
  const atMs = Date.parse(at);
  if (Number.isNaN(atMs)) return at;
  const date = new Date(atMs);
  const now = new Date(nowMs);
  const time = formatClockTime(date, locale);
  if (date.toDateString() === now.toDateString()) return time;
  const day = cachedFormat(weekdayFormats, locale, { weekday: "short" }).format(date);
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
 * or project is a new key, so it imports right away. Pass `force: true` on pull-to-refresh.
 */
export function claimRecordingsImport(
  lastImportAt: Map<string, number>,
  key: string,
  nowMs: number,
  force = false,
): boolean {
  if (!force) {
    const last = lastImportAt.get(key);
    if (last !== undefined && nowMs - last < RECORDINGS_IMPORT_INTERVAL_MS) return false;
  }
  lastImportAt.set(key, nowMs);
  return true;
}

/** Clears the throttle slot after a failed import so the next focus or pull retries immediately. */
export function releaseRecordingsImport(lastImportAt: Map<string, number>, key: string): void {
  lastImportAt.delete(key);
}

export function sharePendingRecordingRequest<T>(
  pending: Map<string, Promise<T>>,
  key: string,
  request: () => Promise<T>,
): Promise<T> {
  const active = pending.get(key);
  if (active !== undefined) return active;
  const started = Promise.resolve()
    .then(request)
    .finally(() => pending.delete(key));
  pending.set(key, started);
  return started;
}

/** Toggles `key` in a set without mutating it. */
export function toggledKey(set: ReadonlySet<string>, key: string): ReadonlySet<string> {
  const next = new Set(set);
  if (!next.delete(key)) next.add(key);
  return next;
}

export interface TodayToast {
  readonly message: string;
  readonly tone?: "default" | "success" | "danger";
  readonly action?: { readonly label: string; readonly onPress: () => void };
}

/** Runs `worker` over `items` with at most `limit` promises in flight, preserving input order. */
export async function runWithConcurrency<T, R>(
  items: ReadonlyArray<T>,
  limit: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  if (items.length === 0) return [];
  const results = new Array<R>(items.length);
  const workerCount = Math.max(1, Math.min(limit, items.length));
  let cursor = 0;
  const runNext = async () => {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await worker(items[index]!);
    }
  };
  await Promise.all(Array.from({ length: workerCount }, () => runNext()));
  return results;
}
