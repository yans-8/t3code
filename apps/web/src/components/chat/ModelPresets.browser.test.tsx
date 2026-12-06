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
import { withoutComposerSpeed } from "../../modelPresets";
import { removeLocalStorageItem } from "../../hooks/useLocalStorage";
import { deriveProviderInstanceEntries } from "../../providerInstances";
import { ComposerModelPicker } from "./ComposerFooterControls";
import { ComposerSpeedButton, describeComposerEffort } from "./ComposerModelEffort";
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

function Picker(props: { onApply: (selection: ModelSelection) => void; quickPresets?: boolean }) {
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
      quickPresets={props.quickPresets ?? false}
      effortColumn={props.quickPresets ? <div>Advanced reasoning</div> : undefined}
      onCombinationSelect={(combination) => {
        setSelection(combination);
        props.onApply(combination);
      }}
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

it("hovers from account through model and reasoning and applies only on the final click", async () => {
  await page.viewport(1152, 800);
  presetStore.set([quick]);
  const onApply = vi.fn();
  await using screen = await render(
    <div className="fixed left-8 bottom-8">
      <Picker onApply={onApply} quickPresets />
    </div>,
  );

  const trigger = screen.getByRole("button", { name: "Choose model" });
  await trigger.click();
  const allModels = page.getByRole("button", { name: "All models…" });
  const popup = allModels.element().closest('[data-slot="popover-positioner"]')!;
  const left = popup.getBoundingClientRect().left;
  expect(Math.abs(left - trigger.element().getBoundingClientRect().left)).toBeLessThan(3);

  await allModels.hover();
  // The preset menu already names the account, so the columns start at Model.
  const terra = page.getByRole("button", { name: "Terra", exact: true });
  await expect.element(terra).toBeVisible();
  expect(page.getByRole("region", { name: "Account", exact: true }).elements()).toHaveLength(0);
  expect(terra.element().getBoundingClientRect().left).toBeGreaterThan(
    allModels.element().getBoundingClientRect().right,
  );
  const getColumnBounds = () =>
    ["Model", "Reasoning", "Speed"].map((name) => {
      const { offsetTop, offsetLeft, offsetWidth } = page
        .getByRole("region", { name, exact: true })
        .element() as HTMLElement;
      return { top: offsetTop, left: offsetLeft, width: offsetWidth };
    });
  const bounds = getColumnBounds();
  expect(new Set(bounds.map(({ top }) => top)).size).toBe(1);
  await terra.hover();
  await page.getByRole("button", { name: "High", exact: true }).hover();
  const fast = page.getByRole("button", { name: "Fast", exact: true });
  await expect.element(fast).toBeVisible();
  expect(getColumnBounds()).toEqual(bounds);
  expect(onApply).not.toHaveBeenCalled();
  expect(Math.abs(popup.getBoundingClientRect().left - left)).toBeLessThan(3);

  await fast.click();
  expect(onApply).toHaveBeenCalledExactlyOnceWith({
    instanceId,
    model: "terra",
    options: [
      { id: "reasoningEffort", value: "high" },
      { id: "serviceTier", value: "priority" },
    ],
  });
  await expect.element(allModels).not.toBeInTheDocument();

  await page.viewport(760, 800);
  await trigger.click();
  await allModels.click();
  const sol = page.getByRole("button", { name: "Sol", exact: true });
  await expect.element(sol).toBeVisible();
  expect(document.activeElement?.closest('[aria-label="Model"]')).toBeTruthy();
  await sol.click();
  await page.getByRole("button", { name: "Medium", exact: true }).click();
  expect(onApply).toHaveBeenCalledTimes(1);
  await page.getByRole("button", { name: "Standard", exact: true }).click();
  expect(onApply).toHaveBeenLastCalledWith({
    instanceId,
    model: "sol",
    options: [
      { id: "reasoningEffort", value: "medium" },
      { id: "serviceTier", value: "standard" },
    ],
  });
  await page.viewport(1152, 800);
});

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

it("keeps complete preset details readable in the docked picker at desktop and narrow widths", async () => {
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  await using _viewport = {
    [Symbol.asyncDispose]: () => page.viewport(viewport.width, viewport.height),
  };
  const longName = "Deep Build with the primary work account";
  presetStore.set([
    ...Array.from({ length: 7 }, (_, index) => ({
      ...quick,
      id: `preset-${index}`,
      name: `Work preset ${index + 1}`,
    })),
    { ...quick, id: "deep", name: longName },
  ]);
  const container = document.createElement("div");
  container.style.cssText = "position:fixed;bottom:24px;left:24px";
  await page.viewport(1200, 720);
  await using screen = await render(
    <ProviderModelPicker
      environmentId={null}
      activeInstanceId={instanceId}
      model="sol"
      lockedProvider={null}
      instanceEntries={entries}
      modelOptionsByInstance={options}
      triggerAriaLabel="Choose model"
      onInstanceModelChange={() => {}}
      modelPresets={{ current: quick.modelSelection, onApply: () => {} }}
      effortColumn={<button type="button">Reasoning controls</button>}
    />,
    { container },
  );
  await screen.getByRole("button", { name: "Choose model" }).click();

  const lastRow = page.getByRole("option", { name: new RegExp(longName) });
  const save = page.getByRole("button", { name: "Save current as preset…" });
  const detail = lastRow.getByText("Work Codex · Terra · Medium · Fast", { exact: true });
  const account = page.getByRole("button", { name: "Work Codex", exact: true });
  await expect.element(account.getByText("Work Codex")).toBeVisible();
  await vi.waitFor(() => {
    const rowBounds = lastRow.element().getBoundingClientRect();
    expect(rowBounds.top).toBeGreaterThan(0);
    expect(rowBounds.bottom).toBeLessThanOrEqual(save.element().getBoundingClientRect().top);
  });

  await page.viewport(375, 420);
  await expect.element(save).toBeInViewport();
  await expect.element(page.getByRole("button", { name: "Reasoning controls" })).toBeInViewport();
  const list = page.getByRole("listbox").element();
  const text = detail.element();
  await vi.waitFor(() => {
    expect(list.getBoundingClientRect().right).toBeLessThanOrEqual(window.innerWidth);
    expect(text.scrollWidth).toBeLessThanOrEqual(text.clientWidth);
  });
  lastRow.element().scrollIntoView({ block: "nearest" });
  await expect.element(lastRow).toBeInViewport();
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
  const allModels = page.getByRole("button", { name: "All models…" });
  await expect.element(page.getByRole("button", { name: /^Quick/ })).toHaveFocus();
  // Down walks past the presets (skipping the disabled one) to the menu rows.
  await userEvent.keyboard("{ArrowDown}");
  await expect.element(page.getByRole("button", { name: /^Build/ })).toHaveFocus();
  await userEvent.keyboard("{ArrowDown}");
  await expect.element(page.getByRole("link", { name: "Manage presets" })).toHaveFocus();
  await userEvent.keyboard("{ArrowDown}");
  await expect.element(allModels).toHaveFocus();
  await userEvent.keyboard("{ArrowDown}");
  await expect.element(page.getByRole("button", { name: /^Quick/ })).toHaveFocus();
  await userEvent.keyboard("{ArrowUp}");
  await expect.element(allModels).toHaveFocus();
  await userEvent.keyboard("{ArrowRight}");
  await vi.waitFor(() =>
    expect(document.activeElement?.closest('[aria-label="Model"]')).toBeTruthy(),
  );
  await page.getByRole("button", { name: "Search models..." }).click();
  await expect.element(page.getByPlaceholder("Search models...")).toHaveFocus();
  await userEvent.keyboard("{Escape}");
  await trigger.click();
  await expect.element(page.getByText("My presets")).toBeVisible();
});

it("lists every account in one menu and applies the same named slot to the chosen account", async () => {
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
  const standalone = { ...build, id: "switch-standalone", name: "Sonam GPT - Build" };
  presetStore.set([fast, build, sonnet, standalone]);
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
      keybindings={compileResolvedKeybindingsConfig([
        { key: "alt+1", command: "modelPicker.jump.1", when: "modelPickerOpen" },
        {
          key: "mod+shift+arrowdown",
          command: "modelPicker.nextProvider",
          when: "modelPickerOpen",
        },
      ])}
      onInstanceModelChange={() => {}}
      modelPresets={{ current: fast.modelSelection, onApply: apply }}
    />,
  );
  const trigger = screen.getByRole("button", { name: /Choose model/ });
  expect(
    trigger.element().querySelector("[data-chat-provider-model-picker-label]")?.textContent,
  ).toBe("Quick");
  expect(trigger.element().querySelector(".lucide-zap")).toBeNull();
  const account = page.getByRole("combobox", { name: "Preset account" });
  const choose = async (control: typeof account, name: string) => {
    await control.click();
    await page.getByRole("option", { name, exact: true }).click();
  };
  await trigger.click();
  await account.click();
  // Accounts are grouped by provider, alphabetical within each, after Recommended.
  expect(
    page
      .getByRole("option")
      .elements()
      .map((option) => option.textContent),
  ).toEqual(["AMS", "Work Codex", "Claude Other", "Claude Primary"]);
  await userEvent.keyboard("{Escape}");
  expect(page.getByRole("combobox", { name: "Preset provider" }).elements()).toHaveLength(0);
  await choose(account, "AMS");
  await expect.element(page.getByRole("button", { name: /^Quick/ })).not.toMatchTextContent(/Fast/);
  await expect.element(page.getByRole("button", { name: /^Build/ })).toBeDisabled();
  const standaloneRow = page.getByRole("button", { name: /^Sonam GPT - Build/ });
  await expect.element(standaloneRow).toBeVisible();
  await choose(account, "Claude Primary");
  await expect.element(standaloneRow).not.toBeInTheDocument();
  await choose(account, "Claude Other");
  await expect.element(page.getByRole("button", { name: /^Quick/ })).toMatchTextContent(/Sonnet/);
  await expect.element(page.getByRole("button", { name: /^Build/ })).toBeDisabled();
  await choose(account, "AMS");
  await expect.element(account).toHaveTextContent("AMS");
  expect(apply).not.toHaveBeenCalled();
  await userEvent.keyboard("{Alt>}1{/Alt}");
  expect(apply).toHaveBeenCalledExactlyOnceWith({
    ...fast,
    modelSelection: { ...withoutComposerSpeed(fast.modelSelection), instanceId: ams },
  });

  await trigger.click();
  await expect.element(account).toHaveTextContent("AMS");
  await choose(account, "Claude Other");
  await expect.element(account).toHaveTextContent("Claude Other");
  await userEvent.keyboard("{Alt>}1{/Alt}");
  expect(apply).toHaveBeenLastCalledWith({
    ...sonnet,
    modelSelection: { ...sonnet.modelSelection, instanceId: claudeOther },
  });
  // Keyboard only: arrows on a preset row walk the account menu (wrapping), then the slot shortcut applies.
  await trigger.click();
  await expect.element(page.getByRole("button", { name: /^Quick/ })).toHaveFocus();
  await userEvent.keyboard("{ArrowRight}");
  await expect.element(account).toHaveTextContent("Claude Primary");
  await userEvent.keyboard("{ArrowRight}");
  await expect.element(account).toHaveTextContent("AMS");
  await userEvent.keyboard("{ArrowLeft}");
  await expect.element(account).toHaveTextContent("Claude Primary");
  await userEvent.keyboard("{Meta>}{Shift>}{ArrowDown}{/Shift}{/Meta}");
  await expect.element(account).toHaveTextContent("AMS");
  await userEvent.keyboard("{Alt>}1{/Alt}");
  expect(apply).toHaveBeenLastCalledWith({
    ...fast,
    modelSelection: { ...withoutComposerSpeed(fast.modelSelection), instanceId: ams },
  });
});

it.each([
  [10, 10, 10, "Yan", "Yan’s Claude"],
  [90, 10, 10, "Yan’s Claude", "Yan’s Claude"],
  [30, 55, 20, "Yan", "Yan"],
  [70, 60, 10, "Sonam", "Sonam"],
  [90, 90, 51, "No verified weekly spare", "No verified weekly spare"],
  [90, 90, 50, "Sonam", "Sonam"],
] as const)(
  "shows the account the mode shortcut applies (Yan use: %i, Claude use: %i, shared use: %i)",
  async (yanUsed, claudeUsed, sharedUsed, buildAccount, deepAccount) => {
    const environmentId = EnvironmentId.make("recommended-presets-test");
    const preferenceKey = `t3code.quickPresetPicker.${environmentId}`;
    removeLocalStorageItem(preferenceKey);
    using cleanup = new DisposableStack();
    cleanup.defer(() => removeLocalStorageItem(preferenceKey));
    const original = entries[0]!.snapshot;
    const yan = ProviderInstanceId.make("codex");
    const sonam = ProviderInstanceId.make("codex_codex_sonam");
    const claude = ProviderInstanceId.make("claudeAgent");
    const now = Date.parse("2026-11-30T17:00:00Z");
    vi.setSystemTime(now);
    using clock = new DisposableStack();
    clock.defer(() => vi.useRealTimers());
    const usage = (usedPercent: number, kind: "session" | "weekly") => {
      const windowDurationMins = kind === "weekly" ? 10_080 : 300;
      // With 37% of the window left, Sonam must retain 49% after the pace buffer.
      const resetsAt = new Date(now + windowDurationMins * 0.37 * 60_000).toISOString();
      return {
        checkedAt: new Date(now).toISOString(),
        windows: [{ id: kind, label: kind, kind, usedPercent, resetsAt, windowDurationMins }],
      };
    };
    const accounts = deriveProviderInstanceEntries([
      {
        ...original,
        instanceId: yan,
        displayName: "Yan",
        usageLimits: usage(yanUsed, "weekly"),
      },
      {
        ...original,
        instanceId: sonam,
        displayName: "Sonam",
        usageLimits: usage(sharedUsed, "weekly"),
      },
      {
        ...original,
        instanceId: claude,
        displayName: "Yan’s Claude",
        driver: ProviderDriverKind.make("claudeAgent"),
        usageLimits: usage(claudeUsed, "weekly"),
      },
    ]);
    const presets: ModelPreset[] = [
      { id: "mode-quick", name: "Quick", modelSelection: { instanceId: yan, model: "terra" } },
      { id: "mode-build", name: "Work", modelSelection: { instanceId: yan, model: "sol" } },
      {
        id: "mode-quick-claude",
        name: "Quick",
        modelSelection: { instanceId: claude, model: "terra" },
      },
      {
        id: "mode-build-claude",
        name: "Work",
        modelSelection: { instanceId: claude, model: "sol" },
      },
      {
        id: "mode-deep",
        name: "Deep",
        modelSelection: { instanceId: claude, model: "terra" },
      },
      {
        id: "mode-deep-codex",
        name: "Deep",
        modelSelection: { instanceId: yan, model: "sol" },
      },
    ];
    const pinned: ModelPreset = {
      id: "sonam-build",
      name: "Sonam GPT - Build",
      modelSelection: { instanceId: sonam, model: "sol" },
    };
    presets.push(pinned);
    presetStore.set(presets);
    const apply = vi.fn();
    await using screen = await render(
      <ProviderModelPicker
        environmentId={environmentId}
        quickPresets
        activeInstanceId={yan}
        model="sol"
        lockedProvider={null}
        instanceEntries={accounts}
        modelOptionsByInstance={new Map(accounts.map((entry) => [entry.instanceId, entry.models]))}
        triggerAriaLabel="Choose model"
        keybindings={compileResolvedKeybindingsConfig([
          { key: "alt+2", command: "modelPicker.jump.2", when: "modelPickerOpen" },
          { key: "alt+4", command: "modelPicker.jump.4", when: "modelPickerOpen" },
        ])}
        onInstanceModelChange={() => {}}
        modelPresets={{ current: presets[1]!.modelSelection, onApply: apply }}
      />,
    );
    const trigger = screen.getByRole("button", { name: /Choose model/ });
    await trigger.click();
    for (const name of ["Quick", "Work"]) {
      await expect
        .element(page.getByRole("button", { name: new RegExp(`^${name} ${buildAccount}`) }))
        .toBeVisible();
    }
    const deepRow = page.getByRole("button", { name: new RegExp(`^Deep ${deepAccount}`) });
    if (buildAccount === "No verified weekly spare") {
      await expect.element(deepRow).toBeDisabled();
      await userEvent.keyboard("{Alt>}2{/Alt}");
      expect(apply).not.toHaveBeenCalled();
      return;
    }
    if (yanUsed === 30) {
      const summary = page.getByLabelText("Capacity for Work", { exact: true });
      await summary.click();
      expect(summary.element().closest("details")?.open).toBe(true);
      expect(summary.element().closest("details")?.textContent).toContain(
        "Spare weekly allowance above pace",
      );
      const alternative = page.getByRole("button", { name: /^Sonam · Sol/ });
      await alternative.click();
      expect(apply).toHaveBeenLastCalledWith(
        expect.objectContaining({
          modelSelection: { instanceId: sonam, model: "sol" },
        }),
      );
      await trigger.click();
    }
    const accountIcon = deepRow.element().querySelector("[data-recommended-account-icon]");
    expect(accountIcon?.querySelector("svg, img")).toBeTruthy();
    await deepRow.click();
    expect(apply).toHaveBeenLastCalledWith(
      expect.objectContaining({
        modelSelection: expect.objectContaining({
          instanceId: deepAccount === "Yan" ? yan : deepAccount === "Sonam" ? sonam : claude,
        }),
      }),
    );
    await trigger.click();
    await userEvent.keyboard("{Alt>}2{/Alt}");
    expect(apply).toHaveBeenLastCalledWith(
      expect.objectContaining({
        modelSelection: {
          instanceId: buildAccount === "Yan" ? yan : buildAccount === "Sonam" ? sonam : claude,
          model: "sol",
        },
      }),
    );

    await trigger.click();
    const pinnedRow = page.getByRole("button", { name: /^Sonam GPT - Build/ });
    await expect.element(pinnedRow).not.toBeInTheDocument();
    apply.mockClear();
    await userEvent.keyboard("{Alt>}4{/Alt}");
    expect(apply).not.toHaveBeenCalled();

    const provider = page.getByRole("combobox", { name: "Preset account" });
    await provider.click();
    // The only Claude account is listed by its provider name.
    await page.getByRole("option", { name: "Claude", exact: true }).click();
    await expect.element(pinnedRow).not.toBeInTheDocument();
    await userEvent.keyboard("{Alt>}4{/Alt}");
    expect(apply).not.toHaveBeenCalled();

    await provider.click();
    await page.getByRole("option", { name: "Yan", exact: true }).click();
    // Saved on Sonam while the menu shows Yan, so the row keeps the account name.
    await expect
      .element(pinnedRow.getByText("Sonam · Sol · Medium", { exact: true }))
      .toBeVisible();
    await pinnedRow.click();
    expect(apply).toHaveBeenCalledExactlyOnceWith(pinned);

    await trigger.click();
    await userEvent.keyboard("{Alt>}4{/Alt}");
    expect(apply).toHaveBeenCalledTimes(2);
    expect(apply).toHaveBeenLastCalledWith(pinned);
  },
);

it("keeps Work selected when speed matches another saved preset", async () => {
  const account = ProviderInstanceId.make("codex_sonam");
  const accounts = deriveProviderInstanceEntries([
    entries[0]!.snapshot,
    { ...entries[0]!.snapshot, instanceId: account, displayName: "Sonam" },
  ]);
  const reasoning = { id: "reasoningEffort", value: "high" };
  const work: ModelPreset = {
    id: "work",
    name: "Work",
    modelSelection: {
      instanceId,
      model: "sol",
      options: [reasoning, { id: "serviceTier", value: "priority" }],
    },
  };
  const saved: ModelPreset = {
    id: "sonam-build",
    name: "Sonam GPT - Build",
    modelSelection: {
      instanceId: account,
      model: "sol",
      options: [reasoning, { id: "serviceTier", value: "standard" }],
    },
  };
  presetStore.set([work, saved]);

  function Composer() {
    const [selection, setSelection] = useState<ModelSelection>({
      ...work.modelSelection,
      instanceId: account,
    });
    return (
      <>
        <ProviderModelPicker
          environmentId={EnvironmentId.make("work-speed-test")}
          quickPresets
          activeInstanceId={account}
          model={selection.model}
          lockedProvider={null}
          instanceEntries={accounts}
          modelOptionsByInstance={
            new Map(accounts.map((entry) => [entry.instanceId, entry.models]))
          }
          triggerAriaLabel="Choose model"
          onInstanceModelChange={() => {}}
          modelPresets={{
            current: selection,
            onApply: (preset) => setSelection(preset.modelSelection),
          }}
        />
        <ComposerSpeedButton
          traits={{
            provider: ProviderDriverKind.make("codex"),
            instanceId: account,
            model: selection.model,
            models: accounts[1]!.snapshot.models,
            modelOptions: selection.options,
            onModelOptionsChange: (options) =>
              setSelection({ ...selection, options: options ?? [] }),
          }}
          size="sm"
          disabled={false}
        />
      </>
    );
  }

  await using screen = await render(<Composer />);
  const model = screen.getByRole("button", { name: /Choose model/ });
  const label = model.getByText("Work", { exact: true });
  const speed = screen.getByRole("button", { name: "Fast" });
  await expect.element(label).toBeVisible();
  await expect.element(speed).toHaveAttribute("aria-pressed", "true");
  await speed.click();
  await expect.element(speed).toHaveAttribute("aria-pressed", "false");
  await expect.element(label).toBeVisible();
  await speed.click();
  await expect.element(speed).toHaveAttribute("aria-pressed", "true");
  await expect.element(label).toBeVisible();
});

it("applies the saved account, model, reasoning, and speed from Recommended", async () => {
  const environmentId = EnvironmentId.make("recommended-explicit-default-test");
  const preferenceKey = `t3code.quickPresetPicker.${environmentId}`;
  removeLocalStorageItem(preferenceKey);
  using cleanup = new DisposableStack();
  cleanup.defer(() => removeLocalStorageItem(preferenceKey));

  const sonam = ProviderInstanceId.make("codex_codex_sonam");
  const claude = ProviderInstanceId.make("claudeAgent");
  const original = entries[0]!.snapshot;
  const accounts = deriveProviderInstanceEntries([
    original,
    { ...original, instanceId: sonam, displayName: "Sonam" },
    {
      ...original,
      instanceId: claude,
      displayName: "Claude",
      driver: ProviderDriverKind.make("claudeAgent"),
    },
  ]);
  const savedDefault: ModelSelection = {
    instanceId: sonam,
    model: "sol",
    options: [
      { id: "reasoningEffort", value: "medium" },
      { id: "serviceTier", value: "priority" },
    ],
  };
  const active: ModelSelection = { instanceId: claude, model: "sol" };
  presetStore.set([
    { id: "quick-codex", name: "Quick", modelSelection: { instanceId, model: "terra" } },
    { id: "work-codex", name: "Work", modelSelection: { instanceId, model: "terra" } },
    { id: "deep-claude", name: "Deep", modelSelection: active },
    {
      id: "deep-codex",
      name: "Deep",
      modelSelection: {
        instanceId,
        model: "sol",
        options: [{ id: "reasoningEffort", value: "high" }],
      },
    },
  ]);
  const select = vi.fn();
  await using screen = await render(
    <ComposerModelPicker
      environmentId={environmentId}
      activeInstanceId={claude}
      model={active.model}
      lockedProvider={null}
      multipleModelsEnabled={false}
      multipleModelSelections={null}
      onMultipleModelSelectionsChange={() => {}}
      selectedModelSelection={active}
      presetDefaultSelection={savedDefault}
      instanceEntries={accounts}
      modelOptionsByInstance={new Map(accounts.map((entry) => [entry.instanceId, entry.models]))}
      keybindings={compileResolvedKeybindingsConfig([
        { key: "alt+2", command: "modelPicker.jump.2", when: "modelPickerOpen" },
      ])}
      triggerAriaLabel="Choose model"
      onProviderModelSelect={select}
    />,
  );
  await screen.getByRole("button", { name: /Choose model/ }).click();
  await expect
    .element(page.getByRole("button", { name: /Quick Sonam/ }))
    .toMatchTextContent(/Terra · Medium · Fast/);
  await expect
    .element(page.getByRole("button", { name: /Work Sonam/ }))
    .toMatchTextContent(/Sol · Medium · Fast/);
  await expect
    .element(page.getByRole("button", { name: /Deep Sonam/ }))
    .toMatchTextContent(/Sol · High · Fast/);
  await userEvent.keyboard("{Alt>}2{/Alt}");
  expect(select).toHaveBeenCalledExactlyOnceWith(sonam, "sol", {
    focusComposer: true,
    modelOptions: savedDefault.options,
  });
});
