import type { ServerProviderUsageWindow } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  buildCapacityVerdict,
  codexAccountInitials,
  isShortRollingWindow,
  toggleHiddenLimitKey,
  windowPaceDelta,
  windowPacePercent,
} from "./usageLimitsCockpit";

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

describe("usageLimitsCockpit", () => {
  const now = Date.parse("2026-11-29T19:00:00Z");

  it("infers weekly pace percent when windowDurationMins is omitted", () => {
    const geminiWeekly: ServerProviderUsageWindow = {
      id: "weekly",
      kind: "other",
      label: "Weekly",
      usedPercent: 63,
      resetsAt: new Date(now + 3 * DAY_MS + 23 * HOUR_MS).toISOString(),
    };
    const pace = windowPacePercent(geminiWeekly, now);
    expect(pace).toBe(57);
    expect(windowPaceDelta(37, pace)).toBe(-20);
  });

  it("identifies short rolling windows for progressive disclosure", () => {
    expect(isShortRollingWindow({ kind: "session", label: "Session" })).toBe(true);
    expect(isShortRollingWindow({ kind: "other", label: "5-hour" })).toBe(true);
    expect(
      isShortRollingWindow({ kind: "weekly", label: "Weekly", windowDurationMins: 10080 }),
    ).toBe(false);
  });

  it("ranks expiring surplus first and separates low/fast watch pools", () => {
    const verdict = buildCapacityVerdict([
      {
        key: "ag:gemini",
        label: "Gemini",
        remaining: 37,
        pacePercent: 57,
        paceDelta: -20,
        resetCompact: "3d 23h",
        resetsAtMs: now + 3 * DAY_MS + 23 * HOUR_MS,
      },
      {
        key: "ag:claude-gpt",
        label: "Claude & GPT",
        remaining: 100,
        pacePercent: null,
        paceDelta: null,
        resetCompact: null,
        resetsAtMs: null,
      },
      {
        key: "codex:s",
        label: "Codex S",
        remaining: 8,
        pacePercent: 4,
        paceDelta: 4,
        resetCompact: "5h 58m",
        resetsAtMs: now + 6 * HOUR_MS,
      },
      {
        key: "codex:y",
        label: "Codex Y",
        remaining: 78,
        pacePercent: 42,
        paceDelta: 36,
        resetCompact: "2d 22h",
        resetsAtMs: now + 2 * DAY_MS + 22 * HOUR_MS,
      },
      {
        key: "claude:weekly",
        label: "Claude",
        remaining: 100,
        pacePercent: 99,
        paceDelta: 1,
        resetCompact: "6d 22h",
        resetsAtMs: now + 6 * DAY_MS + 22 * HOUR_MS,
      },
    ]);

    expect(verdict.sparePools.map((item) => item.key)).toEqual([
      "codex:y",
      "ag:claude-gpt",
      "claude:weekly",
    ]);
    expect(verdict.watch.map((item) => item.key)).toEqual(["codex:s", "ag:gemini"]);
  });

  it("uses one Codex initial unless accounts share a first letter", () => {
    const yan = { key: "y", displayName: "Yan Sim", email: "y@example.com" };
    const sonam = { key: "s", displayName: "Sonam", email: "s@example.com" };
    expect(codexAccountInitials([yan, sonam])).toEqual(
      new Map([
        ["y", "Y"],
        ["s", "S"],
      ]),
    );
    expect(
      codexAccountInitials([
        yan,
        sonam,
        { key: "sa", displayName: null, email: "sam@example.com" },
      ]),
    ).toEqual(
      new Map([
        ["y", "Y"],
        ["s", "SO"],
        ["sa", "SA"],
      ]),
    );
  });

  it("toggles hidden limit keys cleanly", () => {
    expect(toggleHiddenLimitKey(undefined, "claude:fable")).toEqual(["claude:fable"]);
    expect(toggleHiddenLimitKey(["claude:fable"], "claude:fable")).toEqual([]);
  });
});
