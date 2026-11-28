import {
  type ModelPreset,
  type ModelSelection,
  ProviderDriverKind,
  ProviderInstanceId,
} from "@t3tools/contracts";
import { useState } from "react";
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
      () => (change: (presets: ReadonlyArray<ModelPreset>) => ReadonlyArray<ModelPreset>) =>
        presetStore.set(change(presetStore.get())),
  };
});

import { render } from "../../../test/render";
import { deriveProviderInstanceEntries } from "../../providerInstances";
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
