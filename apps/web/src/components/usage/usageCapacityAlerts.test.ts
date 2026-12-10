import { describe, expect, it } from "vite-plus/test";

import {
  CAPACITY_ALERT_WINDOW_MS,
  capacityAlerts,
  type CapacityAlertAccount,
  UNDERUSE_ALERT_POINTS,
} from "./usageCapacityAlerts";

const now = Date.parse("2026-12-09T15:00:00Z");
const hours = (count: number) => now + count * 3_600_000;
const quiet: CapacityAlertAccount = {
  id: "codex",
  label: "Yan",
  reliable: true,
  refill: hours(72),
  paceSpare: 40,
  bankedResetExpiry: null,
  globalReset: null,
};

describe("capacityAlerts", () => {
  it("raises nothing when every deadline is more than 24 hours away", () => {
    const alerts = capacityAlerts(
      [{ ...quiet, bankedResetExpiry: hours(25), globalReset: hours(30) }],
      [{ id: "yan", label: "Yan", endsAt: hours(48), unusedUsd: 40 }],
      now,
    );
    expect(alerts).toEqual([]);
  });

  it("flags an account whose refill is within 24 hours with allowance left above the threshold", () => {
    const account = { ...quiet, refill: hours(10), paceSpare: UNDERUSE_ALERT_POINTS + 15 };
    expect(capacityAlerts([account], [], now)).toEqual([
      { kind: "underuse", key: "underuse:codex", at: hours(10), label: "Yan", unused: 25 },
    ]);
  });

  it("stays quiet at the threshold, past the window, or on an unreliable reading", () => {
    const accounts = [
      { ...quiet, id: "a", refill: hours(10), paceSpare: UNDERUSE_ALERT_POINTS },
      { ...quiet, id: "b", refill: hours(10), reliable: false },
      { ...quiet, id: "c", refill: now + CAPACITY_ALERT_WINDOW_MS + 60_000 },
      { ...quiet, id: "d", refill: hours(10), paceSpare: null },
    ];
    expect(capacityAlerts(accounts, [], now)).toEqual([]);
  });

  it("flags a banked reset that expires within 24 hours", () => {
    const alerts = capacityAlerts([{ ...quiet, bankedResetExpiry: hours(5) }], [], now);
    expect(alerts).toEqual([
      { kind: "bankedReset", key: "banked:codex", at: hours(5), label: "Yan" },
    ]);
  });

  it("flags a reported global reset once for every account it applies to", () => {
    const alerts = capacityAlerts(
      [
        { ...quiet, globalReset: hours(3) },
        { ...quiet, id: "codex_codex_sonam", label: "Sonam", globalReset: hours(3) },
      ],
      [],
      now,
    );
    expect(alerts).toEqual([
      { kind: "globalReset", key: `global:${hours(3)}`, at: hours(3), labels: ["Yan", "Sonam"] },
    ]);
  });

  it("flags API credit that ends within 24 hours with money projected unused", () => {
    const alerts = capacityAlerts(
      [],
      [
        { id: "yan", label: "Yan", endsAt: hours(20), unusedUsd: 34 },
        { id: "spent", label: "Spent", endsAt: hours(20), unusedUsd: null },
      ],
      now,
    );
    expect(alerts).toEqual([
      { kind: "apiCredit", key: "credit:yan", at: hours(20), label: "Yan", unusedUsd: 34 },
    ]);
  });

  it("orders alerts soonest first and ignores deadlines already past", () => {
    const alerts = capacityAlerts(
      [
        {
          ...quiet,
          refill: hours(12),
          paceSpare: 30,
          bankedResetExpiry: hours(2),
          globalReset: hours(-1),
        },
      ],
      [],
      now,
    );
    expect(alerts.map(({ kind }) => kind)).toEqual(["bankedReset", "underuse"]);
  });
});
