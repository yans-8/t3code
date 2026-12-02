import { ProviderDriverKind, ProviderInstanceId, type ServerProvider } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";

import {
  modelAccountRecommendationCapacity,
  modelQuotaCost,
  SONAM_CODEX_ACCOUNT,
} from "./usageLimitVisibility";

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
