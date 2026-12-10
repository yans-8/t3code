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
import { page, userEvent } from "vite-plus/test/browser";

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
// Recommendations pace on the weekly window only; the session window is ignored.
for (const [account, weeklyUsed] of [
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
          usedPercent: weeklyUsed,
          resetsAt: "2026-11-30T17:00:00Z",
        },
        {
          id: "session",
          label: "5-hour",
          kind: "session",
          usedPercent: 100 - weeklyUsed,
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

const PLAN_DETAILS_KEY = "t3code:usage-plan-details-open:v1";
/** Most tests read the capacity queue, which lives in Plan details, so they start with it open. */
function planDetails(open: boolean): Disposable {
  if (open) localStorage.setItem(PLAN_DETAILS_KEY, "true");
  else localStorage.removeItem(PLAN_DETAILS_KEY);
  return { [Symbol.dispose]: () => localStorage.removeItem(PLAN_DETAILS_KEY) };
}

it("fits the shared picker and Automatic in a narrow viewport", async () => {
  using _open = planDetails(true);
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  try {
    await page.viewport(390, 800);
    await using screen = await render(
      <UsageDefaultModel environmentId={primaryId} providers={providers} />,
    );
    await screen.getByRole("button", { name: /^New-thread default/ }).click();
    const automatic = page.getByRole("button", { name: "Automatic", exact: true });
    await expect.element(automatic).toBeVisible();
    const { left, right } = automatic.element().getBoundingClientRect();
    expect(left).toBeGreaterThanOrEqual(0);
    expect(right).toBeLessThanOrEqual(390);
  } finally {
    await page.viewport(viewport.width, viewport.height);
  }
});

it("saves the selected account's preset and its options on the requested environment", async () => {
  using _open = planDetails(true);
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
  const picker = screen.getByRole("button", { name: /^New-thread default/ });
  const saveDefault = screen.getByRole("button", { name: "Save default" });
  await expect.element(picker.getByText("Deep work", { exact: true })).toBeVisible();
  await expect.element(saveDefault).toBeDisabled();
  await expect
    .element(screen.getByRole("button", { name: /Work Codex · Sol/ }))
    .not.toBeInTheDocument();
  await screen.getByRole("button", { name: /Personal Codex · Terra.*76% above pace/ }).click();
  await expect.element(picker).toHaveAccessibleName("New-thread default, Terra");
  expect(writeSettings).not.toHaveBeenCalled();
  await picker.click();
  await page.getByRole("button", { name: /Quick personal/ }).click();
  await expect.element(picker.getByText("Quick personal", { exact: true })).toBeVisible();
  expect(writeSettings).not.toHaveBeenCalled();
  await saveDefault.click();
  await expect
    .poll(() => writeSettings.mock.lastCall)
    .toEqual([
      {
        environmentId: remoteId,
        input: { patch: { defaultModelSelection: savedPreset.modelSelection } },
      },
    ]);
  await picker.click();
  await page.getByRole("button", { name: "All models…" }).click();
  await page.getByRole("button", { name: "Search models..." }).click();
  const speed = page.getByRole("button", { name: "Fast", exact: true });
  await expect.element(speed).toHaveAttribute("aria-pressed", "true");
  await speed.click();
  await expect.element(speed).toHaveAttribute("aria-pressed", "false");
  await userEvent.keyboard("{Escape}");
  await screen.getByRole("textbox", { name: "Preset name" }).fill("Edited personal");
  await screen.getByRole("button", { name: "Save preset changes" }).click();
  await expect.element(picker.getByText("Edited personal", { exact: true })).toBeVisible();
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
  await expect
    .element(screen.getByRole("textbox", { name: "Preset name" }))
    .toHaveValue("Standard copy");
  expect(environments[1]!.serverConfig.settings.modelPresets).toHaveLength(3);

  await picker.click();
  await page.getByRole("button", { name: "Automatic", exact: true }).click();
  await expect.element(picker).toHaveTextContent("Automatic");
  expect(environments[1]!.serverConfig.settings.defaultModelSelection).toEqual(
    savedPreset.modelSelection,
  );
  await saveDefault.click();
  await expect
    .poll(() => writeSettings.mock.lastCall)
    .toEqual([{ environmentId: remoteId, input: { patch: { defaultModelSelection: null } } }]);
  await expect.element(saveDefault).toBeDisabled();
  expect(environments[0]!.serverConfig.settings.defaultModelSelection).toEqual(
    presets[0]!.modelSelection,
  );
});

it("reports unknown capacity for a session-only account", async () => {
  using _open = planDetails(true);
  const sharedWithLimits = {
    ...shared,
    usageLimits: {
      checkedAt: new Date(now).toISOString(),
      windows: [
        {
          id: "session",
          label: "5-hour",
          kind: "session" as const,
          usedPercent: 73,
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
  await expect.element(recommendation).not.toBeInTheDocument();
  await expect.element(screen.getByText("Unknown", { exact: true })).toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: /Personal Codex · Terra/ }))
    .toBeVisible();
});

it.each([
  [13, 308, 0, true],
  [8, 308, 0, false],
  [13, 308, 31, false],
])(
  "applies Sonam's reset-aware buffer with remaining percentage %i, reset in %i min and snapshot age %i min",
  async (remaining, resetMinutes, checkedMinutesAgo, recommended) => {
    using _open = planDetails(true);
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
      await expect.element(recommendation).toHaveAccessibleName(/5% above reserve/);
    } else {
      await expect.element(recommendation).not.toBeInTheDocument();
    }
  },
);

it("shows measured Claude weekly spare with an untouched session window", async () => {
  using _open = planDetails(true);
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
    .element(screen.getByRole("button", { name: /Claude · Opus.*16% above pace/ }))
    .toBeVisible();
});

it("places both accounts with an announced reset above Claude in spendable order", async () => {
  using _open = planDetails(true);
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
  const recommendations = screen.getByRole("button", { name: /% above (pace|reserve)/ });
  await expect
    .element(recommendations.nth(0))
    .toHaveAccessibleName(/Sonam · Terra.*92% above reserve/);
  await expect
    .element(recommendations.nth(1))
    .toHaveAccessibleName(/Personal Codex · Terra.*9% above pace/);
  await expect.element(recommendations.nth(2)).not.toBeInTheDocument();
  await expect.element(screen.getByText("Unknown", { exact: true })).toBeVisible();
});

it("displays the quota-ranked automatic default when no explicit default is saved", async () => {
  using _open = planDetails(true);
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
    .element(screen.getByRole("button", { name: /^New-thread default/ }))
    .toHaveTextContent("Automatic");
  await expect.element(screen.getByText(/Yan’s Claude · Opus 5.5 · Medium/)).toBeVisible();
  await expect.element(screen.getByRole("region", { name: "Action plan" })).toBeVisible();
  await expect.element(screen.getByText(/No verified banked resets to redeem/)).toBeVisible();
});

it("shows a simple action plan for the reset sequence and selects a model only when clicked", async () => {
  using _open = planDetails(true);
  const observedAt = Date.parse("2026-12-06T07:11:45Z");
  const snapshot = (
    base: ServerProvider,
    usedPercent: number,
    resetsAt: string,
    expiresAt: string[],
  ) => ({
    ...base,
    usageLimits: {
      checkedAt: new Date(observedAt).toISOString(),
      windows: [{ id: "week", kind: "weekly" as const, label: "Weekly", usedPercent, resetsAt }],
      resetCredits: { availableCount: expiresAt.length, expiresAt },
    },
  });
  const yan = snapshot(provider("codex", "Yan", "Terra"), 3, "2026-12-12T09:22:44Z", [
    "2026-12-12T22:49:00Z",
    "2026-12-26T06:21:43Z",
  ]);
  const sonam = snapshot(shared, 36, "2026-12-10T11:15:44Z", [
    "2026-12-12T22:52:08Z",
    "2026-12-26T06:23:24Z",
  ]);
  const api = {
    ...provider("opencode_opencode_yan", "OpenCode - Yan", "Sol"),
    driver: ProviderDriverKind.make("opencode"),
  };
  const grant = {
    id: "yan" as const,
    label: "Yan" as const,
    remainingUsd: 43,
    totalUsd: 200,
    startsAt: null,
    endsAt: Date.parse("2026-12-08"),
    checkedAt: observedAt,
    stale: false,
    projection: { unusedUsd: 34, perDayUsd: 4, neededPerDayUsd: 15 },
  };
  const snapshots = [yan, sonam, api];
  const previous = providerMap.get(remoteId)!;
  const previousEnvironments = environments;
  providerMap.set(remoteId, snapshots);
  environments = environments.map((entry) =>
    entry.environmentId === remoteId
      ? {
          ...entry,
          serverConfig: {
            settings: {
              ...entry.serverConfig.settings,
              providerInstances: Object.fromEntries(
                snapshots.map(({ instanceId, driver }) => [instanceId, { driver, enabled: true }]),
              ),
            } as ServerSettings,
          },
        }
      : entry,
  );
  using restore = new DisposableStack();
  restore.defer(() => providerMap.set(remoteId, previous));
  restore.defer(() => {
    environments = previousEnvironments;
  });
  writeSettings.mockClear();
  await using screen = await render(
    <UsageDefaultModel
      environmentId={remoteId}
      providers={snapshots}
      now={observedAt}
      apiGrants={[grant]}
    />,
  );
  const queue = screen.getByRole("region", { name: "Account capacity queue" });
  await expect.element(queue.getByText("97% left", { exact: true })).toBeVisible();
  await expect.element(queue.getByText("10% above pace", { exact: true })).toBeVisible();
  await expect.element(queue.getByText("64% protected", { exact: true })).toBeVisible();
  await expect.element(queue.getByText(/about \$34 projected unused/)).toBeVisible();
  const early = queue.getByText(/Aim for Dec 11 if near empty/).first();
  await expect.element(early).toBeVisible();
  await expect
    .element(queue.getByText(/Wait for the scheduled resets before using banked resets/))
    .toBeVisible();
  await expect.element(queue.getByText(/Redeem before Dec 12.*5:49 PM/)).toBeVisible();
  await expect.element(queue.getByText(/Dec 26.*1:23 AM/)).toBeVisible();
  await queue.getByRole("button", { name: /Yan · Terra.*10% above pace/ }).click();
  await expect.element(screen.getByRole("button", { name: "Save default" })).toBeEnabled();
  expect(writeSettings).not.toHaveBeenCalled();
});

it("shows capacity rows and only critical alerts, with the plan closed until opened", async () => {
  using _closed = planDetails(false);
  const observedAt = Date.parse("2026-12-09T15:00:00Z");
  const snapshot = (
    base: ServerProvider,
    usedPercent: number,
    resetsAt: string,
    expiresAt: string[] = [],
  ) => ({
    ...base,
    usageLimits: {
      checkedAt: new Date(observedAt).toISOString(),
      windows: [
        {
          id: "week",
          kind: "weekly" as const,
          label: "Weekly",
          usedPercent,
          resetsAt,
          windowDurationMins: 10_080,
        },
      ],
      ...(expiresAt.length
        ? { resetCredits: { availableCount: expiresAt.length, expiresAt } }
        : {}),
    },
  });
  // Refills in 10 hours with 60% left: about half the week would go unused.
  const yan = snapshot(provider("codex", "Yan", "Terra"), 40, "2026-12-10T01:00:00Z");
  // A banked reset lapses in 6 hours; the weekly refill is days away.
  const sonam = snapshot(shared, 50, "2026-12-13T15:00:00Z", ["2026-12-09T21:00:00Z"]);
  const grant = {
    id: "yan" as const,
    label: "Yan" as const,
    remainingUsd: 43,
    totalUsd: 200,
    startsAt: Date.parse("2026-11-10"),
    endsAt: Date.parse("2026-12-10"),
    checkedAt: observedAt,
    stale: false,
    projection: { unusedUsd: 34, perDayUsd: 4, neededPerDayUsd: 40 },
  };
  const snapshots = [yan, sonam];
  const previous = providerMap.get(remoteId)!;
  providerMap.set(remoteId, snapshots);
  using restore = new DisposableStack();
  restore.defer(() => providerMap.set(remoteId, previous));
  await using screen = await render(
    <UsageDefaultModel
      environmentId={remoteId}
      providers={snapshots}
      now={observedAt}
      apiGrants={[grant]}
      details={<p>Swap thread accounts</p>}
    />,
  );

  const capacity = screen.getByRole("region", { name: "Capacity" });
  await expect.element(capacity.getByText("60% left", { exact: true })).toBeVisible();
  await expect.element(capacity.getByText("$43 left", { exact: true })).toBeVisible();
  await expect.element(capacity.getByText("Use next", { exact: true })).toBeVisible();
  const alerts = screen.getByRole("group", { name: "Capacity alerts" });
  await expect.element(alerts.getByText(/Yan: about \d+% will go unused/)).toBeVisible();
  await expect.element(alerts.getByText(/Sonam banked reset: redeem before Dec 9/)).toBeVisible();
  await expect
    .element(alerts.getByText(/Yan API credit ends Dec 10 with about \$34/))
    .toBeVisible();
  await expect
    .element(screen.getByRole("region", { name: "Account capacity queue" }))
    .not.toBeInTheDocument();
  await expect.element(screen.getByText("Swap thread accounts")).not.toBeInTheDocument();

  await screen.getByText("Plan details").click();
  await expect.element(screen.getByRole("region", { name: "Action plan" })).toBeVisible();
  await expect.element(screen.getByText("Swap thread accounts")).toBeVisible();
  expect(localStorage.getItem(PLAN_DETAILS_KEY)).toBe("true");
});

it("raises no alert when nothing critical is within 24 hours", async () => {
  using _closed = planDetails(false);
  const observedAt = Date.parse("2026-12-09T15:00:00Z");
  const quiet = {
    ...provider("codex", "Yan", "Terra"),
    usageLimits: {
      checkedAt: new Date(observedAt).toISOString(),
      windows: [
        {
          id: "week",
          kind: "weekly" as const,
          label: "Weekly",
          usedPercent: 40,
          resetsAt: "2026-12-12T15:00:00Z",
          windowDurationMins: 10_080,
        },
      ],
      resetCredits: { availableCount: 1, expiresAt: ["2026-12-11T15:00:00Z"] },
    },
  };
  const previous = providerMap.get(remoteId)!;
  providerMap.set(remoteId, [quiet]);
  using restore = new DisposableStack();
  restore.defer(() => providerMap.set(remoteId, previous));
  await using screen = await render(
    <UsageDefaultModel environmentId={remoteId} providers={[quiet]} now={observedAt} />,
  );
  await expect
    .element(screen.getByRole("region", { name: "Capacity" }).getByText("60% left"))
    .toBeVisible();
  await expect
    .element(screen.getByRole("group", { name: "Capacity alerts" }))
    .not.toBeInTheDocument();
});
