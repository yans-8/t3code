import {
  DEFAULT_SERVER_SETTINGS,
  EnvironmentId,
  type ModelPreset,
  type ModelSelection,
  ProviderDriverKind,
  ProviderInstanceId,
} from "@t3tools/contracts";
import { compileResolvedKeybindingsConfig } from "@t3tools/shared/keybindings";
import { AsyncResult } from "effect/reactivity";
import { useRef, useState } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

const presetStore = vi.hoisted(() => {
  let presets: ReadonlyArray<ModelPreset> = [];
  const listeners = new Set<() => void>();
  return {
    get: () => presets,
    set: (next: ReadonlyArray<ModelPreset>) => {
      presets = next;
      for (const listener of listeners) listener();
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
});

vi.mock(import("~/hooks/useSettings"), async (original) => {
  const { useSyncExternalStore } = await import("react");
  return {
    ...(await original()),
    useEnvironmentModelPresets: () =>
      useSyncExternalStore(presetStore.subscribe, presetStore.get, presetStore.get),
    useUpdateEnvironmentModelPresets:
      () => async (change: (presets: ReadonlyArray<ModelPreset>) => ReadonlyArray<ModelPreset>) => {
        presetStore.set(change(presetStore.get()));
        return AsyncResult.success({ ...DEFAULT_SERVER_SETTINGS, modelPresets: presetStore.get() });
      },
  };
});

import { render } from "../../../test/render";
import { removeLocalStorageItem } from "../../hooks/useLocalStorage";
import { deriveProviderInstanceEntries } from "../../providerInstances";
import { ComposerModelPicker } from "./ComposerFooterControls";
import { describeComposerEffort } from "./ComposerModelEffort";
import { ProviderModelPicker } from "./ProviderModelPicker";

const instanceId = ProviderInstanceId.make("codex_work");
const entries = deriveProviderInstanceEntries([
  {
    instanceId,
    driver: ProviderDriverKind.make("codex"),
    displayName: "Work Codex",
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-01-01T00:00:00.000Z",
    models: ["terra", "sol"].map((slug) => ({
      slug,
      name: slug === "terra" ? "Terra" : "Sol",
      isCustom: false,
      capabilities: {
        optionDescriptors: [
          {
            id: "reasoningEffort",
            label: "Reasoning",
            type: "select" as const,
            options: [
              { id: "medium", label: "Medium", isDefault: true },
              { id: "high", label: "High" },
            ],
          },
          {
            id: "serviceTier",
            label: "Service Tier",
            type: "select" as const,
            options: [
              { id: "standard", label: "Standard", isDefault: true },
              { id: "priority", label: "Fast" },
            ],
          },
        ],
      },
    })),
    slashCommands: [],
    skills: [],
  },
]);
const options = new Map(entries.map((entry) => [entry.instanceId, entry.models]));
const quick: ModelPreset = {
  id: "quick",
  name: "Quick simple tasks",
  modelSelection: {
    instanceId,
    model: "terra",
    options: [
      { id: "reasoningEffort", value: "medium" },
      { id: "serviceTier", value: "priority" },
    ],
  },
};
const retired: ModelPreset = {
  id: "retired",
  name: "Old favorite",
  modelSelection: { instanceId, model: "gpt-retired" },
};

function Picker(props: { onApply: (selection: ModelSelection) => void }) {
  const [selection, setSelection] = useState<ModelSelection>({
    instanceId,
    model: "sol",
    options: [{ id: "reasoningEffort", value: "high" }],
  });
  return (
    <ProviderModelPicker
      environmentId={null}
      activeInstanceId={selection.instanceId}
      model={selection.model}
      lockedProvider={null}
      instanceEntries={entries}
      modelOptionsByInstance={options}
      triggerAriaLabel="Choose model"
      onInstanceModelChange={(nextInstanceId, model) =>
        setSelection({ instanceId: nextInstanceId, model })
      }
      modelPresets={{
        current: selection,
        onApply: ({ modelSelection }) => {
          setSelection(modelSelection);
          props.onApply(modelSelection);
        },
      }}
    />
  );
}

it("applies a preset's whole selection in one pick and keeps an unusable one disabled", async () => {
  presetStore.set([quick, retired]);
  const onApply = vi.fn();
  await using screen = await render(<Picker onApply={onApply} />);
  await screen.getByRole("button", { name: "Choose model" }).click();

  const quickRow = page.getByRole("option", { name: /Quick simple tasks/ });
  await expect.element(quickRow).toMatchTextContent(/Work Codex · Terra · Medium · Fast$/);
  const retiredRow = page.getByRole("option", { name: /Old favorite/ });
  await expect.element(retiredRow).toHaveAttribute("aria-disabled", "true");
  await expect.element(retiredRow).toMatchTextContent(/Work Codex no longer offers gpt-retired\./);

  await quickRow.click();
  expect(onApply).toHaveBeenCalledExactlyOnceWith(quick.modelSelection);
  await expect.element(page.getByPlaceholder("Search models...")).not.toBeInTheDocument();
});

it("saves the current selection as a named preset, then renames and deletes it", async () => {
  presetStore.set([]);
  await using screen = await render(<Picker onApply={() => undefined} />);
  await screen.getByRole("button", { name: "Choose model" }).click();
  await page.getByRole("button", { name: "Save current as preset…" }).click();
  await expect.element(page.getByRole("textbox", { name: "Preset name" })).toHaveFocus();
  await userEvent.keyboard("Deep coding{Enter}");
  expect(presetStore.get()).toEqual([
    {
      id: expect.any(String),
      name: "Deep coding",
      modelSelection: {
        instanceId,
        model: "sol",
        options: [{ id: "reasoningEffort", value: "high" }],
      },
    },
  ]);
  await expect
    .element(page.getByRole("option", { name: /Deep coding/ }))
    .toMatchTextContent(/Work Codex · Sol · High$/);

  await page.getByRole("button", { name: "Preset actions: Deep coding" }).click();
  await page.getByRole("menuitem", { name: "Rename…" }).click();
  const nameField = page.getByRole("textbox", { name: "Preset name" });
  await nameField.fill("Deep work");
  await userEvent.keyboard("{Enter}");
  expect(presetStore.get().map(({ name }) => name)).toEqual(["Deep work"]);

  await page.getByRole("button", { name: "Preset actions: Deep work" }).click();
  await page.getByRole("menuitem", { name: "Delete preset" }).click();
  expect(presetStore.get()).toEqual([]);
});

it("persists quick preset order and applies the saved first slot from the composer", async () => {
  const build: ModelPreset = {
    id: "build",
    name: "Build",
    modelSelection: { instanceId, model: "sol" },
  };
  const quickPreset = { ...quick, name: "Quick" };
  presetStore.set([build, retired, quickPreset]);
  const keybindings = compileResolvedKeybindingsConfig([
    { key: "alt+1", command: "modelPicker.jump.1", when: "modelPickerOpen" },
    { key: "alt+2", command: "modelPicker.jump.2", when: "modelPickerOpen" },
  ]);
  function Composer() {
    const [selection, setSelection] = useState(build.modelSelection);
    const draft = useRef<HTMLTextAreaElement>(null);
    return (
      <>
        <textarea ref={draft} aria-label="Draft" defaultValue="Existing draft text" />
        <ComposerModelPicker
          environmentId={null}
          activeInstanceId={selection.instanceId}
          model={selection.model}
          lockedProvider={null}
          instanceEntries={entries}
          modelOptionsByInstance={options}
          keybindings={keybindings}
          triggerAriaLabel="Choose model"
          multipleModelsEnabled={false}
          multipleModelSelections={null}
          onMultipleModelSelectionsChange={() => {}}
          selectedModelSelection={selection}
          onProviderModelSelect={(instanceId, model, options) => {
            setSelection({ instanceId, model, options: options?.modelOptions ?? [] });
            draft.current?.focus();
          }}
        />
      </>
    );
  }
  await using screen = await render(<Composer />);
  const trigger = screen.getByRole("button", { name: "Choose model", exact: false });
  await expect.element(trigger).toHaveTextContent("Build");
  await trigger.click();
  await expect.element(page.getByText("My presets")).toBeVisible();
  await expect.element(page.getByRole("button", { name: /Old favorite/ })).toBeDisabled();
  await userEvent.keyboard("{Alt>}2{/Alt}");
  await expect.element(page.getByText("My presets")).toBeVisible();

  await page.getByRole("button", { name: "Reorder" }).click();
  await page.getByRole("button", { name: "Move Quick up" }).click();
  await page.getByRole("button", { name: "Cancel" }).click();
  expect(presetStore.get().map(({ id }) => id)).toEqual(["build", "retired", "quick"]);

  await page.getByRole("button", { name: "Reorder" }).click();
  await page.getByRole("button", { name: "Move Quick up" }).click();
  await page.getByRole("button", { name: "Move Quick up" }).click();
  await page.getByRole("button", { name: "Done" }).click();
  expect(presetStore.get().map(({ id }) => id)).toEqual(["quick", "build", "retired"]);

  await userEvent.keyboard("{Alt>}1{/Alt}");
  await expect.element(screen.getByRole("textbox", { name: "Draft" })).toHaveFocus();
  await expect
    .element(screen.getByRole("textbox", { name: "Draft" }))
    .toHaveValue("Existing draft text");
  await expect.element(trigger).toHaveTextContent("Quick");
  await trigger.click();
  await expect
    .element(page.getByRole("button", { name: /^Quick/ }))
    .toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "All models…" }).click();
  await expect.element(page.getByPlaceholder("Search models...")).toHaveFocus();
  await userEvent.keyboard("{Escape}");
  await trigger.click();
  await expect.element(page.getByText("My presets")).toBeVisible();
});

it("remembers accounts by provider and applies the same named slot to the chosen account", async () => {
  const environmentId = EnvironmentId.make("preset-switches-test");
  const preferenceKey = `t3code.quickPresetPicker.${environmentId}`;
  removeLocalStorageItem(preferenceKey);
  using cleanup = new DisposableStack();
  cleanup.defer(() => removeLocalStorageItem(preferenceKey));
  const original = entries[0]!.snapshot;
  const ams = ProviderInstanceId.make("codex_ams");
  const claude = ProviderInstanceId.make("claude_primary");
  const claudeOther = ProviderInstanceId.make("claude_other");
  const withAccounts = deriveProviderInstanceEntries([
    original,
    {
      ...original,
      instanceId: ams,
      displayName: "AMS",
      models: original.models.filter(({ slug }) => slug !== "sol"),
    },
    {
      ...original,
      instanceId: claude,
      displayName: "Claude Primary",
      driver: ProviderDriverKind.make("claudeAgent"),
      models: [{ ...original.models[0]!, name: "Sonnet", slug: "sonnet" }],
    },
    {
      ...original,
      instanceId: claudeOther,
      displayName: "Claude Other",
      driver: ProviderDriverKind.make("claudeAgent"),
      models: [{ ...original.models[0]!, name: "Sonnet", slug: "sonnet" }],
    },
  ]);
  const build: ModelPreset = {
    id: "switch-build",
    name: "Build",
    modelSelection: { instanceId, model: "sol" },
  };
  const fast = { ...quick, name: "Quick" };
  const sonnet: ModelPreset = {
    id: "switch-claude",
    name: "quick",
    modelSelection: { instanceId: claude, model: "sonnet" },
  };
  presetStore.set([fast, build, sonnet]);
  const apply = vi.fn();

  const effort = describeComposerEffort(
    {
      provider: ProviderDriverKind.make("codex"),
      instanceId,
      model: fast.modelSelection.model,
      models: original.models,
      modelOptions: fast.modelSelection.options,
      onModelOptionsChange: () => {},
    },
    "label",
    "sm",
  );
  await using screen = await render(
    <ProviderModelPicker
      environmentId={environmentId}
      quickPresets
      activeInstanceId={instanceId}
      model="terra"
      lockedProvider={null}
      instanceEntries={withAccounts}
      modelOptionsByInstance={
        new Map(withAccounts.map((entry) => [entry.instanceId, entry.models]))
      }
      triggerAriaLabel="Choose model"
      triggerSuffix={effort.suffix}
      presetTriggerSuffix={effort.speedSuffix}
      keybindings={compileResolvedKeybindingsConfig([
        { key: "alt+1", command: "modelPicker.jump.1", when: "modelPickerOpen" },
      ])}
      onInstanceModelChange={() => {}}
      modelPresets={{ current: fast.modelSelection, onApply: apply }}
    />,
  );
  const trigger = screen.getByRole("button", { name: /Choose model/ });
  expect(
    trigger.element().querySelector("[data-chat-provider-model-picker-label]")?.textContent,
  ).toBe("Quick");
  expect(trigger.element().querySelector(".lucide-zap")).not.toBeNull();
  const provider = page.getByRole("combobox", { name: "Preset provider" });
  const account = page.getByRole("combobox", { name: "Preset account" });
  const choose = async (control: typeof provider, name: string) => {
    await control.click();
    await page.getByRole("option", { name, exact: true }).click();
  };
  await trigger.click();
  await choose(account, "AMS");
  await expect.element(page.getByRole("button", { name: /^Build/ })).toBeDisabled();
  await choose(provider, "Claude");
  await choose(account, "Claude Other");
  await expect.element(page.getByRole("button", { name: /^Quick/ })).toMatchTextContent(/Sonnet/);
  await expect.element(page.getByRole("button", { name: /^Build/ })).toBeDisabled();
  await choose(provider, "Codex");
  await expect.element(account).toHaveTextContent("AMS");
  expect(apply).not.toHaveBeenCalled();
  await userEvent.keyboard("{Alt>}1{/Alt}");
  expect(apply).toHaveBeenCalledExactlyOnceWith({
    ...fast,
    modelSelection: { ...fast.modelSelection, instanceId: ams },
  });

  await trigger.click();
  await expect.element(provider).toHaveTextContent("Codex");
  await expect.element(account).toHaveTextContent("AMS");
  await choose(provider, "Claude");
  await expect.element(account).toHaveTextContent("Claude Other");
  await userEvent.keyboard("{Alt>}1{/Alt}");
  expect(apply).toHaveBeenLastCalledWith({
    ...sonnet,
    modelSelection: { ...sonnet.modelSelection, instanceId: claudeOther },
  });
});
