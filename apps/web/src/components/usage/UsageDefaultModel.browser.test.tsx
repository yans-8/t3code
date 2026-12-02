import {
  DEFAULT_SERVER_SETTINGS,
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ModelPreset,
  type ServerProvider,
  type ServerSettings,
  type ServerSettingsPatch,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useSyncExternalStore } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { UsageDefaultModel } from "./UsageDefaultModel";

const writeSettings = vi.hoisted(() => vi.fn());

vi.mock(import("~/state/environments"), async (original) => ({
  ...(await original()),
  useEnvironments: (() => ({ environments: useSyncExternalStore(subscribe, snapshot) })) as never,
  readEnvironment: ((id: EnvironmentId) =>
    environments.find((environment) => environment.environmentId === id) ?? null) as never,
  usePrimaryEnvironmentId: () => primaryId,
  useEnvironmentProviders: () => providerMap,
}));

vi.mock(import("~/state/session"), async (original) => ({
  ...(await original()),
  useEnvironmentScope: () => true,
  readEnvironmentScope: () => true,
}));

vi.mock(import("~/hooks/useSettings"), async (original) => ({
  ...(await original()),
  useEnvironmentModelPresets: () =>
    useSyncExternalStore(subscribe, snapshot).find((entry) => entry.environmentId === remoteId)!
      .serverConfig.settings.modelPresets,
  useUpdateEnvironmentModelPresets:
    (environmentId: EnvironmentId | null) =>
    (change: (presets: readonly ModelPreset[]) => readonly ModelPreset[]) => {
      const current = environments.find((entry) => entry.environmentId === environmentId)!;
      return writeSettings({
        environmentId,
        input: { patch: { modelPresets: change(current.serverConfig.settings.modelPresets) } },
      });
    },
}));

vi.mock(import("~/state/use-atom-command"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    useAtomCommand: ((command: Parameters<typeof actual.useAtomCommand>[0]) =>
      command === serverEnvironment.updateSettings
        ? writeSettings
        : actual.useAtomCommand(command)) as typeof actual.useAtomCommand,
  };
});

import { serverEnvironment } from "../../state/server";

const primaryId = EnvironmentId.make("primary");
const remoteId = EnvironmentId.make("remote");

function provider(id: string, name: string, model: string): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(id),
    driver: ProviderDriverKind.make("codex"),
    displayName: name,
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-11-29T17:00:00Z",
    models: [
      {
        slug: model.toLowerCase(),
        name: model,
        isCustom: false,
        capabilities: {
          optionDescriptors: [
            { id: "fastMode", label: "Fast", type: "boolean", currentValue: false },
          ],
        },
      },
    ],
    slashCommands: [],
    skills: [],
  };
}

const work = provider("codex_work", "Work Codex", "Sol");
const personal = provider("codex_personal", "Personal Codex", "Terra");
const now = Date.parse("2026-11-29T17:00:00Z");
for (const [account, sessionUsed] of [
  [work, 90],
  [personal, 10],
] as const) {
  Object.assign(account, {
    usageLimits: {
      checkedAt: new Date(now).toISOString(),
      windows: [
        {
          id: "weekly",
          label: "Weekly",
          kind: "weekly",
          usedPercent: 10,
          resetsAt: "2026-11-30T17:00:00Z",
        },
        {
          id: "session",
          label: "5-hour",
          kind: "session",
          usedPercent: sessionUsed,
          resetsAt: "2026-11-29T18:00:00Z",
        },
      ],
    },
  });
}
const shared = provider("codex_codex_sonam", "Sonam", "Terra");
const providers = [work, personal];
const savedPreset: ModelPreset = {
  id: "quick",
  name: "Quick personal",
  modelSelection: {
    instanceId: personal.instanceId,
    model: "terra",
    options: [{ id: "fastMode", value: true }],
  },
};
const presets = [
  { id: "work", name: "Deep work", modelSelection: { instanceId: work.instanceId, model: "sol" } },
  savedPreset,
];
let environments = [primaryId, remoteId].map((environmentId) => ({
  environmentId,
  label: environmentId,
  connection: { phase: "connected" },
  serverConfig: {
    settings: {
      ...DEFAULT_SERVER_SETTINGS,
      providerInstances: Object.fromEntries(
        [...providers, shared].map(({ instanceId, driver }) => [
          instanceId,
          { driver, enabled: true },
        ]),
      ),
      defaultModelSelection: presets[0]!.modelSelection,
      modelPresets: presets,
    } as ServerSettings,
  },
}));
const listeners = new Set<() => void>();
const snapshot = () => environments;
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const providerMap = new Map(
  environments.map(({ environmentId }) => [environmentId, [...providers, shared]]),
);

it("aligns the model controls and keeps them within a narrow viewport", async () => {
  const model = work.models[0]!;
  const workWithReasoning: ServerProvider = {
    ...work,
    models: [
      {
        ...model,
        capabilities: {
          ...model.capabilities,
          optionDescriptors: [
            ...(model.capabilities?.optionDescriptors ?? []),
            {
              id: "reasoningEffort",
              label: "Reasoning",
              type: "select",
              role: "reasoning",
              currentValue: "medium",
              options: [
                { id: "low", label: "Low" },
                { id: "medium", label: "Medium" },
              ],
            },
          ],
        },
      },
    ],
  };
  await using screen = await render(
    <UsageDefaultModel environmentId={primaryId} providers={[workWithReasoning, personal]} />,
  );
  const controls = [
    screen.getByRole("combobox", { name: "Provider account" }),
    screen.getByRole("button", { name: "Model", exact: true }),
    screen.getByRole("combobox", { name: "Reasoning" }),
    screen.getByRole("combobox", { name: "Speed" }),
  ];
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  try {
    await page.viewport(960, 800);
    const wide = controls.map((control) => control.element().getBoundingClientRect());
    expect(new Set(wide.map(({ top }) => top)).size).toBe(1);
    expect(new Set(wide.map(({ bottom }) => bottom)).size).toBe(1);

    await page.viewport(390, 800);
    const narrow = controls.map((control) => control.element().getBoundingClientRect());
    for (const { left, right } of narrow) {
      expect(left).toBeGreaterThanOrEqual(0);
      expect(right).toBeLessThanOrEqual(390);
    }
  } finally {
    await page.viewport(viewport.width, viewport.height);
  }
});

it("saves the selected account's preset and its options on the requested environment", async () => {
  writeSettings.mockImplementation(
    async ({
      environmentId,
      input,
    }: {
      environmentId: EnvironmentId;
      input: { patch: ServerSettingsPatch };
    }) => {
      const environment = environments.find((entry) => entry.environmentId === environmentId)!;
      const settings = {
        ...environment.serverConfig.settings,
        defaultModelSelection:
          input.patch.defaultModelSelection === undefined
            ? environment.serverConfig.settings.defaultModelSelection
            : input.patch.defaultModelSelection,
        modelPresets: input.patch.modelPresets ?? environment.serverConfig.settings.modelPresets,
      };
      environments = environments.map((entry) =>
        entry === environment ? { ...entry, serverConfig: { settings } } : entry,
      );
      for (const listener of listeners) listener();
      return AsyncResult.success(settings);
    },
  );
  await using screen = await render(
    <UsageDefaultModel environmentId={remoteId} providers={providers} now={now} />,
  );
  const account = screen.getByRole("combobox", { name: "Provider account" });
  await expect.element(account).toHaveTextContent("Work Codex");
  const presetPicker = screen.getByRole("combobox", { name: "Configuration" });
  await expect
    .element(screen.getByRole("button", { name: /Work Codex · Sol/ }))
    .not.toBeInTheDocument();
  await screen.getByRole("button", { name: /Personal Codex · Terra.*70% spare/ }).click();
  await expect.element(account).toHaveTextContent("Personal Codex");
  expect(writeSettings).not.toHaveBeenCalled();
  await presetPicker.click();
  const preset = page.getByRole("option", { name: /Quick personal/ });
  await expect.element(preset.getByText("Personal Codex · Terra · Fast")).toBeVisible();
  await preset.click();
  const modelPicker = screen.getByRole("button", { name: "Model", exact: true });
  await expect.element(modelPicker).toHaveTextContent("Terra");
  expect(writeSettings).not.toHaveBeenCalled();
  const speed = screen.getByRole("combobox", { name: "Speed" });
  await expect.element(speed).toHaveTextContent("Fast");
  await screen.getByRole("button", { name: "Use as new-thread default" }).click();
  await expect
    .poll(() => writeSettings.mock.lastCall)
    .toEqual([
      {
        environmentId: remoteId,
        input: { patch: { defaultModelSelection: savedPreset.modelSelection } },
      },
    ]);
  await speed.click();
  await page.getByRole("option", { name: "Standard" }).click();
  await expect.element(speed).toHaveTextContent("Standard");
  await screen.getByRole("textbox", { name: "Preset name" }).fill("Edited personal");
  await screen.getByRole("button", { name: "Save preset changes" }).click();
  await expect.element(presetPicker).toHaveTextContent("Edited personal");
  expect(environments[1]!.serverConfig.settings.defaultModelSelection).toEqual(
    savedPreset.modelSelection,
  );
  expect(
    environments[1]!.serverConfig.settings.modelPresets.find(
      (preset) => preset.id === savedPreset.id,
    )?.name,
  ).toEqual("Edited personal");
  await screen.getByRole("button", { name: "Save current as preset…" }).click();
  await screen
    .getByRole("textbox", { name: "Preset name", exact: true })
    .last()
    .fill("Standard copy");
  await screen.getByRole("button", { name: "Save", exact: true }).click();
  await expect.element(presetPicker).toHaveTextContent("Standard copy");
  expect(environments[1]!.serverConfig.settings.modelPresets).toHaveLength(3);

  await screen.getByRole("button", { name: "Use automatic default" }).click();
  await expect
    .poll(() => writeSettings.mock.lastCall)
    .toEqual([{ environmentId: remoteId, input: { patch: { defaultModelSelection: null } } }]);
  await expect.element(screen.getByText("Automatic default", { exact: true })).toBeVisible();
  await expect.element(account).toHaveFocus();
  expect(environments[0]!.serverConfig.settings.defaultModelSelection).toEqual(
    presets[0]!.modelSelection,
  );
});

it.each([
  [74, false],
  [73, true],
])(
  "honors the relative shared Codex buffer with %i percent session use",
  async (usedPercent, recommended) => {
    const sharedWithLimits = {
      ...shared,
      usageLimits: {
        checkedAt: new Date(now).toISOString(),
        windows: [
          {
            id: "session",
            label: "5-hour",
            kind: "session" as const,
            usedPercent,
            resetsAt: "2026-11-29T18:00:00Z",
          },
        ],
      },
    };
    await using screen = await render(
      <UsageDefaultModel
        environmentId={remoteId}
        providers={[...providers, sharedWithLimits]}
        now={now}
      />,
    );
    const recommendation = screen.getByRole("button", { name: /Sonam · Terra/ });
    if (recommended) {
      await expect.element(recommendation).toBeVisible();
    } else {
      await expect.element(recommendation).not.toBeInTheDocument();
    }
    await expect
      .element(screen.getByRole("button", { name: /Personal Codex · Terra/ }))
      .toBeVisible();
  },
);

it.each([
  [13, 308, 0, true],
  [8, 308, 0, false],
  [13, 308, 31, false],
])(
  "applies Sonam's reset-aware buffer with remaining percentage %i, reset in %i min and snapshot age %i min",
  async (remaining, resetMinutes, checkedMinutesAgo, recommended) => {
    const minute = 60_000;
    const sharedWithLimits = {
      ...shared,
      usageLimits: {
        checkedAt: new Date(now - checkedMinutesAgo * minute).toISOString(),
        windows: [
          {
            id: "weekly",
            label: "Weekly",
            kind: "weekly" as const,
            usedPercent: 100 - remaining,
            resetsAt: new Date(now + (6 * 24 + 2) * 60 * minute).toISOString(),
            windowDurationMins: 10_080,
          },
        ],
        resetCredits: {
          availableCount: 1,
          nextExpiresAt: new Date(now + resetMinutes * minute).toISOString(),
        },
      },
    };
    await using screen = await render(
      <UsageDefaultModel
        environmentId={remoteId}
        providers={[...providers, sharedWithLimits]}
        now={now}
      />,
    );
    const recommendation = screen.getByRole("button", { name: /Sonam · Terra/ });
    if (recommended) {
      await expect.element(recommendation.getByText("5% spare", { exact: true })).toBeVisible();
    } else {
      await expect.element(recommendation).not.toBeInTheDocument();
    }
  },
);

it("shows measured Claude weekly spare with an untouched session window", async () => {
  const claude: ServerProvider = {
    ...provider("claudeAgent", "Claude", "Opus"),
    driver: ProviderDriverKind.make("claudeAgent"),
    usageLimits: {
      checkedAt: new Date(now).toISOString(),
      windows: [
        { id: "session", label: "Session", kind: "session", usedPercent: 0 },
        {
          id: "weekly",
          label: "Weekly",
          kind: "weekly",
          usedPercent: 0,
          resetsAt: "2026-12-05T14:00:00Z",
          windowDurationMins: 10_080,
        },
      ],
    },
  };
  const previousProviders = providerMap.get(remoteId)!;
  providerMap.set(remoteId, [...previousProviders, claude]);
  using restore = new DisposableStack();
  restore.defer(() => providerMap.set(remoteId, previousProviders));
  await using screen = await render(
    <UsageDefaultModel environmentId={remoteId} providers={[...providers, claude]} now={now} />,
  );
  await expect
    .element(screen.getByRole("button", { name: /Claude · Opus 16% spare/ }))
    .toBeVisible();
});

it("places both accounts with an announced reset above Claude in spendable order", async () => {
  const observedAt = "2026-12-01T20:11:00.000Z";
  const announcedWeeklyResetAt = "2026-12-02T00:00:00.000Z";
  const account = (
    provider: ServerProvider,
    usedPercent: number,
    resetsAt: string,
  ): ServerProvider => ({
    ...provider,
    usageLimits: {
      checkedAt: observedAt,
      announcedWeeklyResetAt,
      windows: [{ id: "weekly", kind: "weekly", label: "Weekly", usedPercent, resetsAt }],
    },
  });
  const claude: ServerProvider = {
    ...provider("claudeAgent", "Claude", "Opus"),
    driver: ProviderDriverKind.make("claudeAgent"),
    usageLimits: {
      checkedAt: observedAt,
      windows: [
        {
          id: "session",
          kind: "session",
          label: "5-hour",
          usedPercent: 2,
          resetsAt: "2026-12-01T23:30:00.000Z",
        },
      ],
    },
  };
  const snapshots = [
    account(personal, 89, "2026-12-02T17:28:00.000Z"),
    account(shared, 1, "2026-12-08T19:54:00.000Z"),
    claude,
  ];
  const previousProviders = providerMap.get(remoteId)!;
  providerMap.set(remoteId, snapshots);
  using restore = new DisposableStack();
  restore.defer(() => providerMap.set(remoteId, previousProviders));
  await using screen = await render(
    <UsageDefaultModel
      environmentId={remoteId}
      providers={snapshots}
      now={Date.parse(observedAt)}
    />,
  );
  const recommendations = screen.getByRole("button", { name: /% spare/ });
  await expect.element(recommendations.nth(0)).toHaveTextContent("Sonam · Terra92% spare");
  await expect.element(recommendations.nth(1)).toHaveTextContent("Personal Codex · Terra9% spare");
  await expect.element(recommendations.nth(2)).toHaveTextContent("Claude · Opus32% spare");
});

it("displays the quota-ranked automatic default when no explicit default is saved", async () => {
  const checkedAt = "2026-12-02T00:55:00.000Z";
  const observedAt = Date.parse(checkedAt);
  const yanCodex: ServerProvider = {
    ...provider("codex", "Yan", "6.2 Sol"),
    usageLimits: {
      checkedAt,
      announcedWeeklyResetAt: "2026-12-02T00:00:00.000Z",
      windows: [
        {
          id: "weekly",
          kind: "weekly",
          label: "Weekly",
          usedPercent: 100,
          resetsAt: "2026-12-02T17:28:00.000Z",
          windowDurationMins: 10_080,
        },
      ],
    },
  };
  const sonamCodex: ServerProvider = {
    ...provider("codex_codex_sonam", "Sonam", "6.2 Sol"),
    usageLimits: {
      checkedAt,
      announcedWeeklyResetAt: "2026-12-02T00:00:00.000Z",
      windows: [
        {
          id: "weekly",
          kind: "weekly",
          label: "Weekly",
          usedPercent: 100,
          resetsAt: "2026-12-08T19:00:00.000Z",
          windowDurationMins: 10_080,
        },
      ],
    },
  };
  const claude: ServerProvider = {
    ...provider("claudeAgent", "Yan’s Claude", "Claude Opus 5.5"),
    driver: ProviderDriverKind.make("claudeAgent"),
    models: [
      {
        slug: "claude-opus-5-5",
        name: "Claude Opus 5.5",
        isCustom: false,
        capabilities: {
          optionDescriptors: [
            {
              id: "effort",
              label: "Effort",
              type: "select",
              role: "reasoning",
              currentValue: "high",
              options: [
                { id: "medium", label: "Medium" },
                { id: "high", label: "High" },
              ],
            },
            { id: "fastMode", label: "Fast", type: "boolean", currentValue: false },
          ],
        },
      },
    ],
    usageLimits: {
      checkedAt,
      windows: [
        { id: "five_hour", kind: "session", label: "Session", usedPercent: 0 },
        {
          id: "seven_day",
          kind: "weekly",
          label: "Weekly",
          usedPercent: 2,
          resetsAt: "2026-12-06T18:00:00.000Z",
          windowDurationMins: 10_080,
        },
      ],
    },
  };
  const snapshots = [yanCodex, sonamCodex, claude];
  const workPresets: ModelPreset[] = [
    {
      id: "work-codex",
      name: "Work",
      modelSelection: {
        instanceId: yanCodex.instanceId,
        model: "6.2 sol",
        options: [{ id: "fastMode", value: true }],
      },
    },
    {
      id: "work-claude",
      name: "Work",
      modelSelection: {
        instanceId: claude.instanceId,
        model: "claude-opus-5-5",
        options: [{ id: "effort", value: "medium" }],
      },
    },
  ];
  const previousEnvironments = environments;
  const previousProviders = providerMap.get(remoteId)!;
  providerMap.set(remoteId, snapshots);
  environments = environments.map((entry) =>
    entry.environmentId === remoteId
      ? {
          ...entry,
          serverConfig: {
            settings: {
              ...DEFAULT_SERVER_SETTINGS,
              providerInstances: Object.fromEntries(
                snapshots.map(({ instanceId, driver, displayName }) => [
                  instanceId,
                  { driver, displayName, enabled: true },
                ]),
              ),
              defaultModelSelection: null,
              modelPresets: workPresets,
            } as ServerSettings,
          },
        }
      : entry,
  );
  using restore = new DisposableStack();
  restore.defer(() => {
    environments = previousEnvironments;
    providerMap.set(remoteId, previousProviders);
  });

  await using screen = await render(
    <UsageDefaultModel environmentId={remoteId} providers={snapshots} now={observedAt} />,
  );

  await expect
    .element(screen.getByRole("combobox", { name: "Provider account" }))
    .toHaveTextContent("Yan’s Claude");
  await expect
    .element(screen.getByRole("button", { name: "Model", exact: true }))
    .toHaveTextContent("Opus 5.5");
  await expect
    .element(screen.getByRole("combobox", { name: "Effort" }))
    .toHaveTextContent("Medium");
  await expect
    .element(screen.getByRole("combobox", { name: "Speed" }))
    .toHaveTextContent("Standard");
  await expect.element(screen.getByText("Automatic default", { exact: true })).toBeVisible();
});
