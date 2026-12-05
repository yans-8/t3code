import type { LimitAccount } from "@t3tools/shared/usageLimits";
import { RESET_MINUTE } from "@t3tools/shared/usageResetDeadlines";
import { describe, expect, it } from "vite-plus/test";

import {
  alertingResetDeadlines,
  needsYouResetDeadlines,
  nextResetChange,
} from "./needs-you-usage-resets";

const now = Date.parse("2026-12-05T12:00:00.000Z");
const inMinutes = (minutes: number) => new Date(now + minutes * RESET_MINUTE).toISOString();
const label = () => "Codex";

function account(limits: Record<string, unknown>, key = "sonam"): LimitAccount {
  return {
    key,
    driver: "codex",
    displayName: "Sonam's Codex",
    limits: { checkedAt: inMinutes(-5), windows: [], ...limits },
  } as unknown as LimitAccount;
}

const window = (id: string, kind: string, minutes: number) => ({
  id,
  kind,
  label: id,
  usedPercent: 40,
  resetsAt: inMinutes(minutes),
});

describe("needsYouResetDeadlines", () => {
  it("keeps one weekly refill per account and banked expiries, as the Mac's toasts do", () => {
    const deadlines = needsYouResetDeadlines(
      [
        account({
          windows: [
            window("weekly", "weekly", 20),
            window("fable", "weekly", 20),
            window("session", "session", 10),
          ],
          announcedWeeklyResetAt: inMinutes(25),
          resetCredits: { availableCount: 1, nextExpiresAt: inMinutes(29) },
        }),
        account({ windows: [window("weekly", "weekly", 20)] }, "yan"),
      ],
      [],
      label,
    );
    expect(deadlines.map(({ kind, label }) => [kind, label])).toEqual([
      ["refill", "Codex · Sonam's Codex · weekly"],
      ["refill", "Codex · Sonam's Codex · weekly"],
      ["expiry", "Codex · Sonam's Codex"],
    ]);
  });

  it("takes only weekly windows from quota sources", () => {
    const deadlines = needsYouResetDeadlines(
      [],
      [
        {
          key: "agy",
          label: "Antigravity",
          quotaAccounts: [
            {
              id: "a",
              label: "Pro",
              windows: [window("week", "weekly", 15), window("day", "session", 5)],
            },
          ],
        },
      ] as never,
      label,
    );
    expect(deadlines.map(({ label }) => label)).toEqual(["Antigravity · Pro · week"]);
  });
});

describe("alert window", () => {
  const deadlines = needsYouResetDeadlines(
    [
      account({
        windows: [window("weekly", "weekly", 31)],
        resetCredits: { availableCount: 1, nextExpiresAt: inMinutes(4) },
      }),
    ],
    [],
    label,
  );

  it("shows deadlines in their last 30 minutes", () => {
    expect(alertingResetDeadlines(deadlines, now).map(({ kind }) => kind)).toEqual(["expiry"]);
    expect(
      alertingResetDeadlines(deadlines, now + 2 * RESET_MINUTE).map(({ kind }) => kind),
    ).toEqual(["expiry", "refill"]);
  });

  it("wakes when a deadline enters the window or a shown minute passes", () => {
    expect(nextResetChange(deadlines, now + 30_000)).toBe(now + RESET_MINUTE);
    expect(nextResetChange([{ at: now + 100 * RESET_MINUTE }], now)).toBe(now + 70 * RESET_MINUTE);
    expect(nextResetChange([], now)).toBeNull();
  });
});
