import { describe, expect, it } from "@effect/vitest";

import { ProviderInstanceId, type ProviderOptionSelection } from "@t3tools/contracts";

import type { ModelOption } from "../../lib/modelOptions";
import { canCommitModel, tightestProviderQuota } from "./thread-settings-sheet-state";

function modelOption(
  model: string,
  options: ReadonlyArray<ProviderOptionSelection> = [],
): ModelOption {
  return {
    key: `codex:${model}`,
    slug: model,
    label: model,
    subtitle: "",
    providerKey: "codex",
    providerLabel: "Codex",
    providerDriver: "codex",
    isDefault: false,
    isLegacy: false,
    capabilities: {
      optionDescriptors: [
        {
          id: "effort",
          label: "Reasoning",
          type: "select",
          options: [
            { id: "medium", label: "Medium", isDefault: true },
            { id: "high", label: "High" },
          ],
          currentValue: "medium",
        },
        {
          id: "serviceTier",
          label: "Service Tier",
          type: "select",
          options: [
            { id: "default", label: "Standard", isDefault: true },
            { id: "priority", label: "Fast" },
          ],
          currentValue: "default",
        },
      ],
    },
    selection: {
      instanceId: ProviderInstanceId.make("codex"),
      model,
      options,
    },
  };
}

describe("thread settings sheet state", () => {
  // regression: #16816 sync model favorites and visibility across clients
  it("cannot select a hidden model exposed only for visibility management", () => {
    const pending = modelOption("gpt-next");
    expect(
      canCommitModel(pending, [
        { providerKey: "codex", providerLabel: "Codex", models: [{ ...pending, isHidden: true }] },
      ]),
    ).toBe(false);
  });

  it("cannot save a staged model after sign-out removes it from the catalog", () => {
    const pending = modelOption("gemini-native");
    const group = { providerKey: "codex", providerLabel: "Codex", models: [pending] };

    expect(canCommitModel(pending, [group])).toBe(true);
    expect(canCommitModel(pending, [])).toBe(false);
    expect(
      canCommitModel(pending, [
        {
          ...group,
          models: [{ ...pending, isUnavailable: true }],
        },
      ]),
    ).toBe(false);
  });

  it("reports the tightest limit that applies, ignoring windows that already reset", () => {
    const now = Date.parse("2026-12-01T12:00:00Z");
    const window = (id: string, usedPercent: number, extra = {}) => ({
      id,
      kind: "weekly" as const,
      label: id,
      usedPercent,
      ...extra,
    });
    const windows = [
      window("Weekly", 2),
      window("Session", 40, { resetsAt: "2026-12-01T15:00:00Z" }),
      window("Stale", 99, { resetsAt: "2026-12-01T11:00:00Z" }),
      window("Fable only", 90, { modelIds: ["fable"] }),
    ];

    expect(tightestProviderQuota({ windows, model: null, now })).toEqual({
      percentLeft: 60,
      label: "Session",
      resetsAt: "2026-12-01T15:00:00Z",
    });
    expect(tightestProviderQuota({ windows, model: "fable", now })?.percentLeft).toBe(10);
    expect(tightestProviderQuota({ windows: undefined, model: null, now })).toBeNull();
  });
});
