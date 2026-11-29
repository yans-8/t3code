// @effect-diagnostics globalDate:off - The summary works in the device's local wall-clock day, which DateTime.Utc does not model.
import type { EnvironmentThreadShell } from "../state/models.ts";
import type { OrchestrationV2ProviderFailureClass, ScheduledTask } from "@t3tools/contracts";
import { backgroundWorkHoldsCompletion } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";

import { leadOfMessage } from "./reopenHandoff.ts";

/** What the summary reads from a thread; every field is on the sidebar's thread shell. */
export interface EndOfDayThread {
  readonly environmentId: string;
  readonly threadId: string;
  readonly projectId: string;
  readonly title: string;
  readonly archived: boolean;
  readonly snoozedUntil: string | null;
  readonly hasPendingApprovals: boolean;
  readonly hasPendingUserInput: boolean;
  readonly pendingSubagentRequest: "approval" | "user_input" | null;
  readonly pendingGuestMessageCount: number;
  readonly pendingSince: string | null;
  readonly planReady: boolean;
  readonly runtimeStatus: string | null;
  readonly runtimeStartedAt: string | null;
  readonly blockedOnThreadWait: boolean;
  readonly heldByBackgroundWork: boolean;
  readonly lastError: string | null;
  readonly lastErrorClass: OrchestrationV2ProviderFailureClass | null;
  readonly usageLimitResetAt: string | null;
  readonly latestRun: {
    readonly status: string;
    readonly startedAt: string | null;
    readonly completedAt: string | null;
  } | null;
  readonly latestAssistantText: string | null;
  readonly updatedAt: string;
}

export function endOfDayThreadOf(shell: EnvironmentThreadShell): EndOfDayThread {
  const latestMessage = shell.source.latestVisibleMessage;
  const settled =
    shell.latestRun !== null &&
    !ACTIVE_STATUSES.has(shell.latestRun.status) &&
    shell.runtime?.activeRunId !== shell.latestRun.runId;
  return {
    environmentId: shell.environmentId,
    threadId: shell.id,
    projectId: shell.projectId,
    title: shell.title,
    archived: shell.archivedAt !== null || shell.deletedAt !== null,
    snoozedUntil: shell.snoozedUntil,
    hasPendingApprovals: shell.hasPendingApprovals,
    hasPendingUserInput: shell.hasPendingUserInput,
    pendingSubagentRequest: shell.pendingSubagentRequest ?? null,
    pendingGuestMessageCount: shell.pendingGuestMessageCount ?? 0,
    pendingSince: shell.pendingUserInputAt ?? null,
    planReady:
      shell.interactionMode === "plan" &&
      shell.hasActionableProposedPlan &&
      !shell.hasPendingUserInput &&
      settled,
    runtimeStatus: shell.runtime?.status ?? null,
    runtimeStartedAt: shell.runtime?.activityStartedAt ?? shell.latestRun?.startedAt ?? null,
    blockedOnThreadWait: shell.blockedOnThreadWait === true,
    heldByBackgroundWork: backgroundWorkHoldsCompletion(shell.pendingBackgroundTasks),
    lastError: shell.runtime?.lastError ?? null,
    lastErrorClass: shell.runtime?.lastErrorClass ?? null,
    usageLimitResetAt: shell.runtime?.usageLimitResetAt ?? null,
    latestRun:
      shell.latestRun === null
        ? null
        : {
            status: shell.latestRun.status,
            startedAt: shell.latestRun.startedAt,
            completedAt: shell.latestRun.completedAt,
          },
    latestAssistantText: latestMessage?.role === "assistant" ? latestMessage.text : null,
    updatedAt: shell.updatedAt,
  };
}

const ACTIVE_STATUSES: ReadonlySet<string> = new Set([
  "preparing",
  "queued",
  "starting",
  "running",
  "waiting",
]);

/** The most recent local `dayStartHour`:00 at or before `nowMs`. */
export function dayStartAt(nowMs: number, dayStartHour: number): number {
  const start = new Date(nowMs);
  start.setHours(dayStartHour, 0, 0, 0);
  if (start.getTime() > nowMs) start.setDate(start.getDate() - 1);
  return start.getTime();
}

/** The local day start `days` days after `dayStartMs`, keeping the wall-clock hour across DST. */
function addLocalDays(dayStartMs: number, days: number): number {
  const date = new Date(dayStartMs);
  date.setDate(date.getDate() + days);
  return date.getTime();
}

export function parseReminderTime(
  value: string,
): { readonly hour: number; readonly minute: number } | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value);
  return match ? { hour: Number(match[1]), minute: Number(match[2]) } : null;
}

/** The next local occurrence of an "HH:MM" reminder strictly after `nowMs`, or null when off. */
export function nextReminderAt(nowMs: number, reminderTime: string): number | null {
  const time = parseReminderTime(reminderTime);
  if (time === null) return null;
  const next = new Date(nowMs);
  next.setHours(time.hour, time.minute, 0, 0);
  if (next.getTime() <= nowMs) next.setDate(next.getDate() + 1);
  return next.getTime();
}

export type EndOfDayReason =
  | { readonly kind: "finished" }
  | { readonly kind: "approval" }
  | { readonly kind: "subagentApproval" }
  | { readonly kind: "input" }
  | { readonly kind: "subagentInput" }
  | { readonly kind: "guest"; readonly count: number }
  | { readonly kind: "planReady" }
  | { readonly kind: "failed" }
  | { readonly kind: "running" }
  | { readonly kind: "waitingOnThread" }
  | { readonly kind: "backgroundWork" }
  | { readonly kind: "usageLimit" }
  | { readonly kind: "snoozed" }
  | { readonly kind: "scheduledTask" };

export interface EndOfDayRow {
  readonly key: string;
  readonly environmentId: string;
  readonly threadId: string | null;
  readonly scheduledTaskId: string | null;
  readonly projectId: string;
  readonly title: string;
  /** When it finished, started waiting or running, or is due. */
  readonly at: string | null;
  readonly reason: EndOfDayReason;
  /** Plain-text detail: what it finished, the agent's last words, or the error. */
  readonly line: string | null;
}

export interface EndOfDaySummary {
  readonly finished: ReadonlyArray<EndOfDayRow>;
  readonly waitingOnYou: ReadonlyArray<EndOfDayRow>;
  readonly running: ReadonlyArray<EndOfDayRow>;
  readonly queued: ReadonlyArray<EndOfDayRow>;
}

export interface EndOfDayScheduledTask {
  readonly environmentId: string;
  readonly task: Pick<
    ScheduledTask,
    "id" | "title" | "enabled" | "projectId" | "threadId" | "nextRunAt" | "blockedByPolicy"
  >;
}

function timeMs(value: string | null | undefined): number | null {
  if (!value) return null;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : ms;
}

function firstLine(text: string | null): string | null {
  const line = text
    ?.split("\n")
    .map((part) => part.trim())
    .find((part) => part.length > 0);
  return line === undefined ? null : line.length > 200 ? `${line.slice(0, 199).trimEnd()}…` : line;
}

function waitingReason(thread: EndOfDayThread, dayStartMs: number): EndOfDayReason | null {
  if (thread.hasPendingApprovals) return { kind: "approval" };
  if (thread.pendingSubagentRequest === "approval") return { kind: "subagentApproval" };
  if (thread.hasPendingUserInput) return { kind: "input" };
  if (thread.pendingSubagentRequest === "user_input") return { kind: "subagentInput" };
  if (thread.pendingGuestMessageCount > 0) {
    return { kind: "guest", count: thread.pendingGuestMessageCount };
  }
  if (thread.planReady) return { kind: "planReady" };
  const failedAt = timeMs(thread.latestRun?.completedAt ?? thread.latestRun?.startedAt);
  if (
    thread.latestRun?.status === "failed" &&
    thread.lastErrorClass !== "usage_limit" &&
    failedAt !== null &&
    failedAt >= dayStartMs
  ) {
    return { kind: "failed" };
  }
  return null;
}

function othersReason(thread: EndOfDayThread): EndOfDayReason | null {
  if (thread.runtimeStatus === "failed" && thread.lastErrorClass === "usage_limit") {
    return { kind: "usageLimit" };
  }
  if (thread.runtimeStatus === "running" && thread.blockedOnThreadWait) {
    return { kind: "waitingOnThread" };
  }
  if (thread.runtimeStatus !== null && ACTIVE_STATUSES.has(thread.runtimeStatus)) {
    return { kind: "running" };
  }
  if (thread.heldByBackgroundWork) return { kind: "backgroundWork" };
  return null;
}

const byAtDescending = (left: EndOfDayRow, right: EndOfDayRow) =>
  (timeMs(right.at) ?? 0) - (timeMs(left.at) ?? 0);
const byAtAscending = (left: EndOfDayRow, right: EndOfDayRow) =>
  (timeMs(left.at) ?? 0) - (timeMs(right.at) ?? 0);

/**
 * Sorts threads into the end-of-day sections. "Today" starts at the latest local
 * `dayStartHour`; "tomorrow" ends one day after the next day start. A thread lands in at most
 * one section, the one that most needs the user.
 */
export function buildEndOfDaySummary(input: {
  readonly threads: ReadonlyArray<EndOfDayThread>;
  readonly scheduledTasks: ReadonlyArray<EndOfDayScheduledTask>;
  readonly nowMs: number;
  readonly dayStartHour: number;
}): EndOfDaySummary {
  const dayStartMs = dayStartAt(input.nowMs, input.dayStartHour);
  const tomorrowEndMs = addLocalDays(dayStartMs, 2);
  const finished: EndOfDayRow[] = [];
  const waitingOnYou: EndOfDayRow[] = [];
  const running: EndOfDayRow[] = [];
  const queued: EndOfDayRow[] = [];

  for (const thread of input.threads) {
    if (thread.archived) continue;
    const base = {
      key: `thread:${thread.environmentId}:${thread.threadId}`,
      environmentId: thread.environmentId,
      threadId: thread.threadId,
      scheduledTaskId: null,
      projectId: thread.projectId,
      title: thread.title,
    };
    const lead =
      thread.latestAssistantText === null ? null : leadOfMessage(thread.latestAssistantText);

    const wakeMs = timeMs(thread.snoozedUntil);
    if (wakeMs !== null && wakeMs > input.nowMs) {
      if (wakeMs < tomorrowEndMs) {
        queued.push({ ...base, at: thread.snoozedUntil, reason: { kind: "snoozed" }, line: lead });
      }
      continue;
    }

    const waiting = waitingReason(thread, dayStartMs);
    if (waiting !== null) {
      waitingOnYou.push({
        ...base,
        at:
          waiting.kind === "failed"
            ? (thread.latestRun?.completedAt ?? thread.updatedAt)
            : (thread.pendingSince ?? thread.updatedAt),
        reason: waiting,
        line: waiting.kind === "failed" ? (firstLine(thread.lastError) ?? lead) : lead,
      });
      continue;
    }

    const others = othersReason(thread);
    if (others !== null) {
      running.push({
        ...base,
        at:
          others.kind === "usageLimit"
            ? thread.usageLimitResetAt
            : (thread.runtimeStartedAt ?? thread.updatedAt),
        reason: others,
        line: lead,
      });
      continue;
    }

    const completedMs = timeMs(thread.latestRun?.completedAt);
    if (
      thread.latestRun?.status === "completed" &&
      completedMs !== null &&
      completedMs >= dayStartMs
    ) {
      finished.push({
        ...base,
        at: thread.latestRun.completedAt,
        reason: { kind: "finished" },
        line: lead,
      });
    }
  }

  for (const { environmentId, task } of input.scheduledTasks) {
    const dueMs = timeMs(task.nextRunAt);
    if (!task.enabled || task.blockedByPolicy !== undefined || dueMs === null) continue;
    if (dueMs < input.nowMs || dueMs >= tomorrowEndMs) continue;
    queued.push({
      key: `task:${environmentId}:${task.id}`,
      environmentId,
      threadId: task.threadId,
      scheduledTaskId: task.id,
      projectId: task.projectId,
      title: task.title,
      at: task.nextRunAt,
      reason: { kind: "scheduledTask" },
      line: null,
    });
  }

  return {
    finished: [...finished].sort(byAtDescending),
    waitingOnYou: [...waitingOnYou].sort(byAtDescending),
    running: [...running].sort(byAtDescending),
    queued: [...queued].sort(byAtAscending),
  };
}

export interface EndOfDayMarkdownSection {
  readonly title: string;
  readonly empty: string;
  readonly rows: ReadonlyArray<{
    readonly title: string;
    readonly project: string | null;
    readonly when: string | null;
    readonly detail: string | null;
  }>;
}

function escapeMarkdownInline(text: string): string {
  return text.replace(/([\\`*_[\]])/g, "\\$1");
}

/** The summary as a Markdown list, one heading per section. */
export function endOfDayMarkdown(
  heading: string,
  sections: ReadonlyArray<EndOfDayMarkdownSection>,
): string {
  const lines = [`# ${heading}`];
  for (const section of sections) {
    lines.push("", `## ${section.title} (${section.rows.length})`, "");
    if (section.rows.length === 0) {
      lines.push(`- ${section.empty}`);
      continue;
    }
    for (const row of section.rows) {
      const meta = [row.project, row.when].flatMap((part) =>
        part ? [escapeMarkdownInline(part)] : [],
      );
      const head = `**${escapeMarkdownInline(row.title)}**${
        meta.length > 0 ? ` (${meta.join(", ")})` : ""
      }`;
      lines.push(
        row.detail === null || row.detail === ""
          ? `- ${head}`
          : `- ${head}: ${escapeMarkdownInline(row.detail)}`,
      );
    }
  }
  return `${lines.join("\n")}\n`;
}
