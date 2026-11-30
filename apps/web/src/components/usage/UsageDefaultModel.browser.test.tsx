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
  useEnvironmentModelPresets: () => presets,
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
          optionDescriptors: [{ id: "fast", label: "Fast", type: "boolean" }],
        },
      },
    ],
    slashCommands: [],
    skills: [],
  };
}

const work = provider("codex_work", "Work Codex", "Sol");
const personal = provider("codex_personal", "Personal Codex", "Terra");
const providers = [work, personal];
const savedPreset: ModelPreset = {
  id: "quick",
  name: "Quick personal",
  modelSelection: {
    instanceId: personal.instanceId,
    model: "terra",
    options: [{ id: "fast", value: true }],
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
        providers.map(({ instanceId, driver }) => [instanceId, { driver, enabled: true }]),
      ),
      defaultModelSelection: presets[0]!.modelSelection,
    } as ServerSettings,
  },
}));
const listeners = new Set<() => void>();
const snapshot = () => environments;
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const providerMap = new Map(environments.map(({ environmentId }) => [environmentId, providers]));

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
        defaultModelSelection: input.patch.defaultModelSelection ?? null,
      };
      environments = environments.map((entry) =>
        entry === environment ? { ...entry, serverConfig: { settings } } : entry,
      );
      for (const listener of listeners) listener();
      return AsyncResult.success(settings);
    },
  );
  await using screen = await render(
    <UsageDefaultModel environmentId={remoteId} providers={providers} />,
  );
  const account = screen.getByRole("combobox", { name: "Provider account" });
  await expect.element(account).toHaveTextContent("Work Codex");
  await account.click();
  await page.getByRole("option", { name: "Personal Codex" }).click();
  expect(writeSettings).not.toHaveBeenCalled();
  const modelPicker = screen.getByRole("button", { name: "Model or preset" });
  await modelPicker.click();
  await expect.element(page.getByRole("option", { name: /Deep work/ })).not.toBeInTheDocument();
  await page.getByRole("option", { name: /Quick personal/ }).click();
  await expect
    .poll(() => writeSettings.mock.calls)
    .toEqual([
      [
        {
          environmentId: remoteId,
          input: { patch: { defaultModelSelection: savedPreset.modelSelection } },
        },
      ],
    ]);
  await expect.element(modelPicker).toHaveTextContent("Terra");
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
