import {
  DEFAULT_SERVER_SETTINGS,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerConfig,
  type ServerProvider,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { resolveRecommendedModelPresets } from "./recommendedModelPresets";

const yan = ProviderInstanceId.make("codex");
const sonam = ProviderInstanceId.make("codex_codex_sonam");
const claude = ProviderInstanceId.make("claudeAgent");
const model = "model";
const before = Date.parse("2026-12-01T22:30:00.000Z");
const announcedWeeklyResetAt = "2026-12-02T00:00:00.000Z";
const after = Date.parse(announcedWeeklyResetAt) + 60_000;
const weekly = {
  id: "weekly",
  kind: "weekly",
  label: "Weekly",
  usedPercent: 20,
  resetsAt: "2026-12-04T22:30:00.000Z",
  windowDurationMins: 10_080,
} as const;

function provider(
  instanceId: ServerProvider["instanceId"],
  driver = ProviderDriverKind.make("codex"),
): ServerProvider {
  return {
    instanceId,
    driver,
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-12-01T22:20:00.000Z",
    models: [{ slug: model, name: "Model", isCustom: false, capabilities: null }],
    slashCommands: [],
    skills: [],
    usageLimits: {
      checkedAt: "2026-12-01T22:20:00.000Z",
      windows: [{ ...weekly, usedPercent: instanceId === yan ? 55 : 20 }],
      ...(instanceId === sonam ? { announcedWeeklyResetAt } : {}),
    },
  };
}

const settings = {
  ...DEFAULT_SERVER_SETTINGS,
  providerInstances: {
    ...DEFAULT_SERVER_SETTINGS.providerInstances,
    [sonam]: { driver: ProviderDriverKind.make("codex"), enabled: true, config: {} },
  },
  modelPresets: [
    { id: "quick", name: "Quick", modelSelection: { instanceId: yan, model } },
    { id: "work", name: "Work", modelSelection: { instanceId: yan, model } },
    { id: "deep", name: "Deep", modelSelection: { instanceId: claude, model } },
  ],
};

function config(providers: readonly ServerProvider[]) {
  return { providers, settings } as unknown as ServerConfig;
}

describe("recommended model presets", () => {
  it("spends fresh Codex quota before the announced refill and drops stale readings after it", () => {
    const snapshot = config([
      provider(yan),
      provider(sonam),
      provider(claude, ProviderDriverKind.make("claudeAgent")),
    ]);
    const work = (data: ServerConfig, now: number) =>
      resolveRecommendedModelPresets(data, null, null, now).find(({ mode }) => mode === "work");
    expect(work(snapshot, before)?.selection.instanceId).toBe(sonam);
    expect(work(snapshot, after)).toBeUndefined();
    const yanRefreshed = provider(yan);
    expect(
      work(
        config([
          {
            ...yanRefreshed,
            usageLimits: { ...yanRefreshed.usageLimits!, checkedAt: new Date(after).toISOString() },
          },
          provider(sonam),
        ]),
        after,
      )?.selection.instanceId,
    ).toBe(yan);
  });

  it("uses the exact saved Work selection and keeps compatible Quick on the same account", () => {
    const snapshot = config([provider(yan), provider(sonam)]);
    const saved = { instanceId: yan, model, options: [{ id: "reasoning", value: "high" }] };
    const picks = resolveRecommendedModelPresets(snapshot, null, saved, before);
    expect(picks.find(({ mode }) => mode === "work")?.selection).toEqual(saved);
    expect(picks.find(({ mode }) => mode === "quick")?.selection.instanceId).toBe(yan);
  });

  it("does not suggest switching accounts in account-locked threads", () => {
    const snapshot = config([provider(yan), provider(sonam)]);
    const picks = resolveRecommendedModelPresets(snapshot, null, null, before, yan);
    expect(picks).toHaveLength(2);
    expect(picks.every(({ selection }) => selection.instanceId === yan)).toBe(true);
  });

  it("does not route through Sonam when protected capacity would be crossed", () => {
    const shared = provider(sonam);
    const snapshot = config([
      provider(yan),
      {
        ...shared,
        usageLimits: { checkedAt: shared.checkedAt, windows: [{ ...weekly, usedPercent: 53 }] },
      },
    ]);
    expect(
      resolveRecommendedModelPresets(snapshot, null, null, before).find(
        ({ mode }) => mode === "work",
      )?.selection.instanceId,
    ).toBe(yan);
  });
});
