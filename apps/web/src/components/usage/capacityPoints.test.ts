import { ProviderDriverKind, ProviderInstanceId, type ServerProvider } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";

import {
  compareModelAccountCapacity,
  modelAccountCapacity,
  modelAccountRecommendationCapacity,
  modelQuotaCost,
  SONAM_CODEX_ACCOUNT,
} from "@t3tools/shared/usageLimits";

const now = Date.parse("2026-12-01T15:00:00Z");
const weekly = (instanceId: string, driver: "codex" | "claudeAgent", usedPercent: number) =>
  ({
    instanceId: ProviderInstanceId.make(instanceId),
    driver: ProviderDriverKind.make(driver),
    usageLimits: {
      checkedAt: new Date(now).toISOString(),
      windows: [
        {
          id: "weekly",
          label: "Weekly",
          kind: "weekly",
          usedPercent,
          windowDurationMins: 10_080,
          // Half the week left, so pace leaves 50% remaining.
          resetsAt: new Date(now + 84 * 60 * 60_000).toISOString(),
        },
      ],
    },
  }) as unknown as ServerProvider;

it("compares spare quota by account size and model cost", () => {
  // Yan: 61% left at 50% pace = 11 spare on a Pro 200 account = 2,200 points.
  const yan = modelAccountRecommendationCapacity(weekly("codex", "codex", 39), "gpt-6.2-sol", now);
  // Sonam: 70% left = 20 spare minus the max(15, 5) reserve = 5 on Pro 100 = 500 points.
  const sonam = modelAccountRecommendationCapacity(
    weekly(SONAM_CODEX_ACCOUNT, "codex", 30),
    "gpt-6.2-sol",
    now,
  );
  // Claude Max 5x: 15 spare x 120 = 1,800 points on Opus, a quarter of that on Fable.
  const claude = weekly("claudeAgent", "claudeAgent", 35);
  expect(yan?.points).toBe(2_200);
  expect(sonam?.points).toBe(500);
  expect(modelAccountRecommendationCapacity(claude, "claude-opus-5-5", now)?.points).toBe(1_800);
  expect(modelAccountRecommendationCapacity(claude, "claude-fable-5-2", now)?.points).toBe(450);
  expect(modelQuotaCost("gpt-6.2-astra")).toBe(3.7);
  expect(modelQuotaCost("claude-haiku-5-5")).toBe(0.5);
});

it("distinguishes protected, exhausted, stale and missing quota and ranks a fresh successor", () => {
  const yan = weekly("codex", "codex", 4);
  const sonam = weekly(SONAM_CODEX_ACCOUNT, "codex", 36);
  const claude = weekly("claudeAgent", "claudeAgent", 45);
  const capacity = (provider: ServerProvider, at = now) =>
    modelAccountCapacity(provider, "sol", at);
  expect(capacity(sonam)).toMatchObject({ status: "protected", protected: 64, spendable: 0 });
  expect(capacity(yan, now + 31 * 60_000).status).toBe("stale");
  const { usageLimits: _unused, ...missing } = yan;
  expect(capacity(missing).status).toBe("unknown");
  expect(
    capacity({
      ...yan,
      usageLimits: {
        checkedAt: new Date(now).toISOString(),
        windows: [],
        unavailable: { reason: "unsupported" },
      },
    }).status,
  ).toBe("unavailable");
  expect(compareModelAccountCapacity(capacity(yan), capacity(claude))).toBeLessThan(0);
  const exhausted = capacity(weekly("codex", "codex", 100));
  expect(exhausted).toMatchObject({ status: "exhausted", remaining: 0, spendable: 0 });
  expect(compareModelAccountCapacity(exhausted, capacity(claude))).toBeGreaterThan(0);
  expect(compareModelAccountCapacity(capacity(yan), capacity(yan))).toBe(0);
  expect(
    capacity(
      {
        ...yan,
        usageLimits: {
          checkedAt: new Date(now + 84 * 3_600_000).toISOString(),
          windows: [
            {
              kind: "weekly",
              id: "weekly",
              label: "Weekly",
              usedPercent: 0,
              resetsAt: new Date(now + 252 * 3_600_000).toISOString(),
            },
          ],
        },
      },
      now + 84 * 3_600_000,
    ),
  ).toMatchObject({ status: "onPace", remaining: 100 });
});

it("ranks by weekly spare per hour left and ignores the session window", () => {
  // Live readings, 2026-12-06 00:33 ET.
  const at = Date.parse("2026-12-06T05:33:00Z");
  const hours = (h: number) => new Date(at + h * 3_600_000).toISOString();
  const provider = (
    instanceId: string,
    driver: "codex" | "claudeAgent",
    windows: ReadonlyArray<Record<string, unknown>>,
  ) =>
    ({
      instanceId: ProviderInstanceId.make(instanceId),
      driver: ProviderDriverKind.make(driver),
      usageLimits: { checkedAt: new Date(at).toISOString(), windows },
    }) as unknown as ServerProvider;
  // Claude: session 60% left with 2.6 h of 5 h to go (8 spare); weekly 48% left, refills in 12.4 h.
  const claude = provider("claudeAgent", "claudeAgent", [
    {
      id: "session",
      label: "Session",
      kind: "session",
      usedPercent: 40,
      windowDurationMins: 300,
      resetsAt: hours(2.6),
    },
    {
      id: "weekly",
      label: "Weekly",
      kind: "weekly",
      usedPercent: 52,
      windowDurationMins: 10_080,
      resetsAt: hours(12.43),
    },
  ]);
  // Yan's Codex: 11 spare, refills in 148 h.
  const yan = provider("codex", "codex", [
    {
      id: "weekly",
      label: "Weekly",
      kind: "weekly",
      usedPercent: 1,
      windowDurationMins: 10_080,
      resetsAt: hours(148),
    },
  ]);
  const c = modelAccountRecommendationCapacity(claude, "claude-opus-5-5", at);
  const y = modelAccountRecommendationCapacity(yan, "gpt-6.2-sol", at);
  expect(c?.spendable).toBe(41);
  expect(Math.round(c?.pointsPerHour ?? 0)).toBe(396);
  expect(y?.spendable).toBe(11);
  expect(Math.round(y?.pointsPerHour ?? 0)).toBe(15);
  // A sliver about to refill counts as three hours, not one.
  const sliver = provider("codex", "codex", [
    {
      id: "weekly",
      label: "Weekly",
      kind: "weekly",
      usedPercent: 79,
      windowDurationMins: 10_080,
      resetsAt: hours(1),
    },
  ]);
  const s = modelAccountRecommendationCapacity(sliver, "gpt-6.2-sol", at);
  expect(s?.pointsPerHour).toBe((s?.points ?? 0) / 3);
});
