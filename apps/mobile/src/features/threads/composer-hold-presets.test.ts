import {
  DEFAULT_SERVER_SETTINGS,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerConfig,
  type ServerProvider,
} from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";

vi.mock("../personal/playbooks/playbookLaunch", () => ({
  modelPresetReadiness: () => ({ ready: true }),
}));

const { composerHoldPresets } = await import("./composer-hold-presets");

const claude = ProviderInstanceId.make("claudeAgent");
const model = "claude-opus-5-5";
const reasoning = (value: string) => ({ id: "effort", value });
const fast = { id: "fastMode", value: true };

const provider = {
  instanceId: claude,
  driver: ProviderDriverKind.make("claudeAgent"),
  enabled: true,
  installed: true,
  version: null,
  status: "ready",
  auth: { status: "authenticated" },
  checkedAt: "2026-12-04T22:00:00.000Z",
  models: [
    {
      slug: model,
      name: "Claude Opus 5.5",
      isCustom: false,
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
          },
          { id: "fastMode", label: "Fast Mode", type: "boolean" },
        ],
      },
    },
  ],
  slashCommands: [],
  skills: [],
} as unknown as ServerProvider;

const config = {
  providers: [provider],
  settings: {
    ...DEFAULT_SERVER_SETTINGS,
    modelPresets: [
      {
        id: "deep",
        name: "Deep",
        modelSelection: { instanceId: claude, model, options: [reasoning("high")] },
      },
      {
        id: "work",
        name: "Work",
        modelSelection: { instanceId: claude, model, options: [reasoning("medium")] },
      },
      {
        id: "deep-fast",
        name: "Deep",
        modelSelection: { instanceId: claude, model, options: [reasoning("high"), fast] },
      },
      {
        id: "work-fast",
        name: "Work",
        modelSelection: { instanceId: claude, model, options: [reasoning("medium"), fast] },
      },
    ],
  },
} as unknown as ServerConfig;

it("lists each pick once, without speed, and carries the bolt's speed", () => {
  const presets = composerHoldPresets({
    config,
    projectId: null,
    current: { instanceId: claude, model, options: [reasoning("medium"), fast] },
    now: Date.parse("2026-12-04T22:00:00.000Z"),
    lockedProviderInstanceId: claude,
    modeLabels: { quick: "Quick", work: "Work", deep: "Deep" },
  });
  const titles = presets.map(({ title }) => title);
  expect(new Set(titles).size).toBe(titles.length);
  expect(presets.some(({ subtitle }) => subtitle.includes("Fast"))).toBe(false);
  for (const preset of presets) {
    expect(preset.selection.options).toContainEqual(fast);
  }
});
