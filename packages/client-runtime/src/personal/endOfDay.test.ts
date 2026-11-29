// @effect-diagnostics globalDate:off - Fixtures build local wall-clock times.
import { ProjectId, ScheduledTaskId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  buildEndOfDaySummary,
  dayStartAt,
  endOfDayMarkdown,
  type EndOfDayThread,
  nextReminderAt,
  parseReminderTime,
} from "./endOfDay.ts";

const local = (day: number, hour: number, minute = 0) =>
  new Date(2026, 10, day, hour, minute).getTime();
const iso = (ms: number) => new Date(ms).toISOString();

function thread(overrides: Partial<EndOfDayThread> & { readonly threadId: string }) {
  return {
    environmentId: "env",
    projectId: "project",
    title: overrides.threadId,
    archived: false,
    snoozedUntil: null,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    pendingSubagentRequest: null,
    pendingGuestMessageCount: 0,
    pendingSince: null,
    planReady: false,
    runtimeStatus: "completed",
    runtimeStartedAt: null,
    blockedOnThreadWait: false,
    heldByBackgroundWork: false,
    lastError: null,
    lastErrorClass: null,
    usageLimitResetAt: null,
    latestRun: null,
    latestAssistantText: null,
    updatedAt: iso(local(28, 9)),
    ...overrides,
  } satisfies EndOfDayThread;
}

const completedAt = (ms: number) => ({
  status: "completed",
  startedAt: iso(ms - 60_000),
  completedAt: iso(ms),
});

describe("dayStartAt", () => {
  it("is today's start hour once it has passed, else yesterday's", () => {
    expect(dayStartAt(local(28, 18), 0)).toBe(local(28, 0));
    expect(dayStartAt(local(28, 18), 6)).toBe(local(28, 6));
    expect(dayStartAt(local(28, 3), 6)).toBe(local(27, 6));
    expect(dayStartAt(local(28, 6), 6)).toBe(local(28, 6));
  });
});

describe("nextReminderAt", () => {
  it("is off for an empty or malformed time", () => {
    expect(nextReminderAt(local(28, 12), "")).toBeNull();
    expect(nextReminderAt(local(28, 12), "25:00")).toBeNull();
    expect(nextReminderAt(local(28, 12), "9:30")).toBeNull();
    expect(parseReminderTime("17:45")).toEqual({ hour: 17, minute: 45 });
  });

  it("is later today, or tomorrow once the time has passed", () => {
    expect(nextReminderAt(local(28, 12), "17:30")).toBe(local(28, 17, 30));
    expect(nextReminderAt(local(28, 17, 30), "17:30")).toBe(local(29, 17, 30));
    expect(nextReminderAt(local(28, 20), "17:30")).toBe(local(29, 17, 30));
  });
});

describe("buildEndOfDaySummary", () => {
  const nowMs = local(28, 18);

  it("lists runs that completed since the day start with the message's first sentence", () => {
    const summary = buildEndOfDaySummary({
      nowMs,
      dayStartHour: 6,
      scheduledTasks: [],
      threads: [
        thread({
          threadId: "today",
          latestRun: completedAt(local(28, 10)),
          latestAssistantText: "**Fixed the login redirect.** Also added tests.",
        }),
        thread({ threadId: "later", latestRun: completedAt(local(28, 15)) }),
        thread({ threadId: "before-day-start", latestRun: completedAt(local(28, 5)) }),
        thread({ threadId: "archived", archived: true, latestRun: completedAt(local(28, 11)) }),
        thread({
          threadId: "interrupted",
          latestRun: { ...completedAt(local(28, 12)), status: "interrupted" },
        }),
      ],
    });
    expect(summary.finished.map((row) => row.threadId)).toEqual(["later", "today"]);
    expect(summary.finished[1]?.line).toBe("Fixed the login redirect.");
  });

  it("puts a thread that needs the user under waiting, not finished", () => {
    const summary = buildEndOfDaySummary({
      nowMs,
      dayStartHour: 0,
      scheduledTasks: [],
      threads: [
        thread({
          threadId: "approval",
          hasPendingApprovals: true,
          runtimeStatus: "waiting",
          latestRun: completedAt(local(28, 10)),
        }),
        thread({ threadId: "question", hasPendingUserInput: true }),
        thread({ threadId: "child", pendingSubagentRequest: "user_input" }),
        thread({ threadId: "guest", pendingGuestMessageCount: 2 }),
        thread({ threadId: "plan", planReady: true }),
        thread({
          threadId: "failed",
          runtimeStatus: "failed",
          lastError: "Provider crashed\nstack",
          latestRun: { ...completedAt(local(28, 11)), status: "failed" },
        }),
        thread({
          threadId: "old-failure",
          runtimeStatus: "failed",
          latestRun: { ...completedAt(local(26, 11)), status: "failed" },
        }),
      ],
    });
    expect(summary.finished).toEqual([]);
    expect(
      Object.fromEntries(summary.waitingOnYou.map((row) => [row.threadId, row.reason.kind])),
    ).toEqual({
      approval: "approval",
      question: "input",
      child: "subagentInput",
      guest: "guest",
      plan: "planReady",
      failed: "failed",
    });
    expect(summary.waitingOnYou.find((row) => row.threadId === "failed")?.line).toBe(
      "Provider crashed",
    );
  });

  it("separates running work and work waiting on something else", () => {
    const summary = buildEndOfDaySummary({
      nowMs,
      dayStartHour: 0,
      scheduledTasks: [],
      threads: [
        thread({ threadId: "running", runtimeStatus: "running" }),
        thread({ threadId: "child-wait", runtimeStatus: "running", blockedOnThreadWait: true }),
        thread({
          threadId: "subagents",
          heldByBackgroundWork: true,
          latestRun: completedAt(local(28, 12)),
        }),
        thread({
          threadId: "limited",
          runtimeStatus: "failed",
          lastErrorClass: "usage_limit",
          usageLimitResetAt: iso(local(28, 21)),
          latestRun: { ...completedAt(local(28, 12)), status: "failed" },
        }),
      ],
    });
    expect(
      Object.fromEntries(summary.running.map((row) => [row.threadId, row.reason.kind])),
    ).toEqual({
      running: "running",
      "child-wait": "waitingOnThread",
      subagents: "backgroundWork",
      limited: "usageLimit",
    });
    expect(summary.waitingOnYou).toEqual([]);
  });

  it("queues snoozes and scheduled tasks due before tomorrow's day ends", () => {
    const summary = buildEndOfDaySummary({
      nowMs,
      dayStartHour: 6,
      threads: [
        thread({ threadId: "wakes-tomorrow", snoozedUntil: iso(local(29, 9)) }),
        thread({
          threadId: "wakes-next-week",
          snoozedUntil: iso(local(29, 9) + 7 * 86_400_000),
          hasPendingApprovals: true,
        }),
        thread({ threadId: "woke", snoozedUntil: iso(local(28, 9)), hasPendingUserInput: true }),
      ],
      scheduledTasks: [
        {
          environmentId: "env",
          task: {
            id: ScheduledTaskId.make("due"),
            title: "Nightly triage",
            enabled: true,
            projectId: ProjectId.make("project"),
            threadId: null,
            nextRunAt: iso(local(29, 2)),
          },
        },
        {
          environmentId: "env",
          task: {
            id: ScheduledTaskId.make("after-tomorrow"),
            title: "Later",
            enabled: true,
            projectId: ProjectId.make("project"),
            threadId: null,
            nextRunAt: iso(local(30, 7)),
          },
        },
        {
          environmentId: "env",
          task: {
            id: ScheduledTaskId.make("disabled"),
            title: "Off",
            enabled: false,
            projectId: ProjectId.make("project"),
            threadId: null,
            nextRunAt: iso(local(29, 8)),
          },
        },
      ],
    });
    expect(summary.queued.map((row) => row.scheduledTaskId ?? row.threadId)).toEqual([
      "due",
      "wakes-tomorrow",
    ]);
    expect(summary.waitingOnYou.map((row) => row.threadId)).toEqual(["woke"]);
  });
});

describe("endOfDayMarkdown", () => {
  it("writes each section with its count and an empty line for empty ones", () => {
    expect(
      endOfDayMarkdown("End of day", [
        {
          title: "Finished today",
          empty: "Nothing finished today",
          rows: [
            { title: "Fix *login*", project: "web", when: "2h ago", detail: "Fixed it." },
            { title: "Docs", project: null, when: null, detail: null },
          ],
        },
        { title: "Waiting on you", empty: "Nothing waits on you", rows: [] },
      ]),
    ).toBe(
      [
        "# End of day",
        "",
        "## Finished today (2)",
        "",
        "- **Fix \\*login\\*** (web, 2h ago): Fixed it.",
        "- **Docs**",
        "",
        "## Waiting on you (0)",
        "",
        "- Nothing waits on you",
        "",
      ].join("\n"),
    );
  });
});
