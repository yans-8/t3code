import {
  ProviderDriverKind,
  ProviderInstanceId,
  type ProviderOptionSelection,
  type ServerProviderModel,
} from "@t3tools/contracts";
import { createModelCapabilities } from "@t3tools/shared/model";
import { useState } from "react";
import { expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import {
  ComposerEffortColumn,
  ComposerSpeedButton,
  describeComposerEffort,
} from "./ComposerModelEffort";
import type { TraitsSelectionInput } from "./TraitsPicker";

// Shaped like Devin over ACP: its session mode comes first, and its reasoning id is its own.
const models: ReadonlyArray<ServerProviderModel> = [
  {
    slug: "fusion",
    name: "Fusion (Claude Opus 5.5 Medium + SWE-2 High)",
    isCustom: false,
    capabilities: createModelCapabilities({
      optionDescriptors: [
        {
          id: "mode",
          label: "Session Mode",
          type: "select",
          currentValue: "bypass",
          options: [
            { id: "code", label: "Code" },
            { id: "plan", label: "Plan" },
            { id: "bypass", label: "Bypass Permissions" },
          ],
        },
        {
          id: "thought_level",
          label: "Thinking",
          type: "select",
          role: "reasoning",
          currentValue: "medium",
          options: [
            { id: "low", label: "Low" },
            { id: "medium", label: "Medium" },
            { id: "high", label: "High" },
          ],
        },
        {
          id: "speed",
          label: "Speed",
          type: "select",
          currentValue: "standard",
          options: [
            { id: "standard", label: "Standard" },
            { id: "fast", label: "Fast" },
          ],
        },
        { id: "auto_approve", label: "Auto-approve tools", type: "boolean", currentValue: false },
      ],
    }),
  },
];

function traitsInput(
  modelOptions: ReadonlyArray<ProviderOptionSelection>,
  onModelOptionsChange: (next: ReadonlyArray<ProviderOptionSelection> | undefined) => void,
): TraitsSelectionInput {
  return {
    provider: ProviderDriverKind.make("acpRegistry"),
    instanceId: ProviderInstanceId.make("devin"),
    models,
    model: "fusion",
    modelOptions,
    onModelOptionsChange,
  };
}

function Column() {
  const [options, setOptions] = useState<ReadonlyArray<ProviderOptionSelection>>([]);
  const traits = traitsInput(options, (next) => setOptions(next ?? []));
  return (
    <>
      <div data-model-picker-effort>
        <ComposerEffortColumn traits={traits} />
      </div>
      <p role="status">{describeComposerEffort(traits, "bars", "sm").suffix}</p>
    </>
  );
}

it("draws an agent's reasoning as bars and keeps its mode out of the levels", async () => {
  await using screen = await render(<Column />, { router: false }); // no routes involved
  const status = screen.getByRole("status");
  expect(status.element().querySelector("[data-composer-effort-glyph]")).not.toBeNull();
  await expect.element(status).toHaveTextContent("");

  const levels = screen.getByRole("radiogroup", { name: "Thinking" });
  await expect.element(levels.getByRole("radio")).toHaveLength(3);
  await expect.element(screen.getByRole("radio", { name: "Plan" })).not.toBeInTheDocument();

  // Up and Down walk from the levels through the option rows without opening their menus.
  await userEvent.tab();
  await expect.element(screen.getByRole("radio", { name: "Medium" })).toHaveFocus();
  await userEvent.keyboard("{ArrowDown}{ArrowDown}{ArrowDown}");
  const speed = screen.getByRole("button", { name: "Speed: Standard" });
  await expect.element(speed).toHaveFocus();
  await expect.element(page.getByRole("menuitemradio")).not.toBeInTheDocument();
  await userEvent.keyboard("{ArrowRight}");
  await expect.element(page.getByRole("menuitemradio", { name: "Standard" })).toHaveFocus();
  await userEvent.keyboard("{ArrowLeft}");
  await expect.element(page.getByRole("menuitemradio")).not.toBeInTheDocument();
  await expect.element(speed).toHaveFocus();

  await userEvent.click(screen.getByText("Auto-approve tools"));
  await expect
    .element(screen.getByRole("switch", { name: "Auto-approve tools" }))
    .toHaveAttribute("aria-checked", "true");

  await userEvent.click(screen.getByRole("button", { name: "Session Mode: Bypass Permissions" }));
  await userEvent.click(page.getByRole("menuitemradio", { name: "Plan" }));
  await expect
    .element(screen.getByRole("button", { name: "Session Mode: Plan" }))
    .toBeInTheDocument();
  await expect.element(page.getByRole("menuitemradio")).not.toBeInTheDocument();
});

it("focuses a reasoning level by its first letter without selecting it", async () => {
  await using screen = await render(<Column />, { router: false }); // no routes involved
  await userEvent.tab();
  await expect.element(screen.getByRole("radio", { name: "Medium" })).toHaveFocus();
  await userEvent.keyboard("l");
  await expect.element(screen.getByRole("radio", { name: "Low" })).toHaveFocus();
  await expect
    .element(screen.getByRole("radio", { name: "Medium" }))
    .toHaveAttribute("aria-checked", "true");
  for (const key of ["{Control>}h{/Control}", "{Meta>}h{/Meta}", "{Alt>}h{/Alt}", "{Delete}"]) {
    await userEvent.keyboard(key);
    await expect.element(screen.getByRole("radio", { name: "Low" })).toHaveFocus();
  }
  await userEvent.keyboard("H");
  await expect.element(screen.getByRole("radio", { name: "High" })).toHaveFocus();
  // Wraps past the last level back to the first match.
  await userEvent.keyboard("m");
  await expect.element(screen.getByRole("radio", { name: "Medium" })).toHaveFocus();
  await userEvent.keyboard("h{Enter}");
  await expect
    .element(screen.getByRole("radio", { name: "High" }))
    .toHaveAttribute("aria-checked", "true");
});

const cyberAccessModels: ReadonlyArray<ServerProviderModel> = [
  {
    slug: "gpt-cyber",
    name: "GPT Cyber",
    isCustom: false,
    capabilities: createModelCapabilities({
      optionDescriptors: [
        {
          id: "reasoningEffort",
          label: "Reasoning",
          type: "select",
          role: "reasoning",
          currentValue: "medium",
          options: [
            { id: "medium", label: "Medium" },
            { id: "high", label: "High" },
          ],
        },
        {
          id: "cyberAccessProgram",
          label: "Cyber Access",
          type: "select",
          currentValue: "standard",
          options: [
            { id: "standard", label: "Standard" },
            { id: "daybreakBlue", label: "Daybreak Blue" },
          ],
        },
      ],
    }),
  },
];

it("hides Cyber Access when asked and keeps its program in what a pick writes", async () => {
  const written: Array<ReadonlyArray<ProviderOptionSelection>> = [];
  function CyberColumn(props: { hideCyberAccess: boolean }) {
    const [options, setOptions] = useState<ReadonlyArray<ProviderOptionSelection>>([
      { id: "cyberAccessProgram", value: "daybreakBlue" },
    ]);
    const traits: TraitsSelectionInput = {
      provider: ProviderDriverKind.make("codex"),
      instanceId: ProviderInstanceId.make("codex"),
      models: cyberAccessModels,
      model: "gpt-cyber",
      modelOptions: options,
      hideCyberAccess: props.hideCyberAccess,
      onModelOptionsChange: (next) => {
        written.push(next ?? []);
        setOptions(next ?? []);
      },
    };
    return (
      <div data-model-picker-effort>
        <ComposerEffortColumn traits={traits} />
      </div>
    );
  }

  await using screen = await render(<CyberColumn hideCyberAccess={false} />, { router: false });
  await expect
    .element(screen.getByRole("button", { name: "Cyber Access: Daybreak Blue" }))
    .toBeInTheDocument();

  await screen.rerender(<CyberColumn hideCyberAccess />);
  await expect.element(screen.getByText("Cyber Access")).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("radio", { name: "High" }));
  await expect
    .element(screen.getByRole("radio", { name: "High" }))
    .toHaveAttribute("aria-checked", "true");
  expect(written.at(-1)).toContainEqual({ id: "cyberAccessProgram", value: "daybreakBlue" });
});

it.each(["codex", "claudeAgent"] as const)(
  "toggles %s speed without changing reasoning or opening the model picker",
  async (provider) => {
    const speed: ProviderOptionSelection =
      provider === "codex"
        ? { id: "serviceTier", value: "priority" }
        : { id: "fastMode", value: true };
    const model = {
      ...models[0]!,
      capabilities: createModelCapabilities({
        optionDescriptors: [
          {
            id: "thought_level",
            label: "Thinking",
            type: "select",
            role: "reasoning",
            currentValue: "medium",
            options: [
              { id: "medium", label: "Medium" },
              { id: "high", label: "High" },
            ],
          },
          provider === "codex"
            ? {
                id: speed.id,
                label: "Service Tier",
                type: "select",
                currentValue: "default",
                options: [
                  { id: "default", label: "Standard" },
                  { id: "priority", label: "Fast" },
                ],
              }
            : { id: speed.id, label: "Fast", type: "boolean", currentValue: false },
        ],
      }),
    };
    const reasoning = { id: "thought_level", value: "high" };
    const written: Array<ReadonlyArray<ProviderOptionSelection>> = [];
    function Composer() {
      const [options, setOptions] = useState<ReadonlyArray<ProviderOptionSelection>>([
        reasoning,
        speed,
      ]);
      const traits = {
        ...traitsInput(options, (next) => {
          written.push(next ?? []);
          setOptions(next ?? []);
        }),
        provider: ProviderDriverKind.make(provider),
        models: [model],
      };
      return (
        <>
          <button type="button">
            {model.slug} {describeComposerEffort(traits, "label", "sm").suffix}
          </button>
          <ComposerSpeedButton traits={traits} size="sm" disabled={false} />
        </>
      );
    }
    await using screen = await render(<Composer />, { router: false });
    const speedButton = () =>
      screen.getByRole("button", { name: provider === "codex" ? /^Speed:/ : "Fast" });
    const modelButton = screen.getByRole("button", { name: "fusion High" });
    expect(modelButton.element().querySelector("[data-composer-control-icon]")).toBeNull();
    const glyph = () => speedButton().element().querySelector("svg");
    expect(glyph()?.getAttribute("stroke-linejoin")).toBe("round");
    expect(glyph()?.getAttribute("fill")).toBe("currentColor");
    await speedButton().click();
    if (provider === "codex") {
      await screen.getByRole("menuitemradio", { name: "Standard" }).click();
    }
    expect(glyph()?.getAttribute("fill")).toBe("none");
    expect(written[0]).toEqual([
      reasoning,
      { id: speed.id, value: provider === "codex" ? "default" : false },
    ]);
    await speedButton().click();
    if (provider === "codex") {
      await screen.getByRole("menuitemradio", { name: "Fast" }).click();
    }
    expect(written[1]).toEqual([reasoning, speed]);
    await expect.element(modelButton).toBeInTheDocument();
  },
);

it("offers Standard and Fast in the speed menu on a catalog with a saved retired tier", async () => {
  const model = {
    ...models[0]!,
    capabilities: createModelCapabilities({
      optionDescriptors: [
        {
          id: "serviceTier",
          label: "Service Tier",
          type: "select",
          currentValue: "default",
          options: [
            { id: "default", label: "Standard" },
            { id: "priority", label: "Fast" },
            { id: "ultrafast", label: "Ultrafast" },
          ],
        },
      ],
    }),
  };
  const written: Array<ReadonlyArray<ProviderOptionSelection>> = [];
  function Composer() {
    const [options, setOptions] = useState<ReadonlyArray<ProviderOptionSelection>>([
      { id: "serviceTier", value: "ultrafast" },
    ]);
    const traits = {
      ...traitsInput(options, (next) => {
        written.push(next ?? []);
        setOptions(next ?? []);
      }),
      provider: ProviderDriverKind.make("codex"),
      models: [model],
    };
    return <ComposerSpeedButton traits={traits} size="sm" disabled={false} />;
  }
  await using screen = await render(<Composer />, { router: false });
  await screen.getByRole("button", { name: "Speed: Fast" }).click();
  await expect
    .element(screen.getByRole("menuitemradio", { name: "Fast" }))
    .toHaveAttribute("aria-checked", "true");
  await expect
    .element(screen.getByRole("menuitemradio", { name: "Ultrafast" }))
    .not.toBeInTheDocument();
  await screen.getByRole("menuitemradio", { name: "Standard" }).click();
  await screen.getByRole("button", { name: "Speed: Standard" }).click();
  await screen.getByRole("menuitemradio", { name: "Fast" }).click();
  expect(written).toEqual([
    [{ id: "serviceTier", value: "default" }],
    [{ id: "serviceTier", value: "priority" }],
  ]);
});
