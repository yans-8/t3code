import type {
  ModelSelection,
  ProviderOptionDescriptor,
  ProviderOptionSelection,
} from "@t3tools/contracts";
import { getProviderOptionCurrentValue } from "@t3tools/shared/model";

type SpeedChoice = {
  readonly id: ProviderOptionSelection["value"];
  readonly kind: "standard" | "fast" | "ultrafast";
};

export function composerSpeed(
  descriptors: ReadonlyArray<ProviderOptionDescriptor>,
  options: { readonly hideUltrafast?: boolean } = {},
): {
  readonly id: string;
  readonly choices: ReadonlyArray<SpeedChoice>;
  readonly current: SpeedChoice;
} | null {
  const serviceTier = descriptors.find(
    (descriptor) => descriptor.id === "serviceTier" && descriptor.type === "select",
  );
  if (serviceTier?.type === "select") {
    const choices = serviceTier.options.flatMap<SpeedChoice>(({ id, label }) => {
      if (id === "default") return [{ id, kind: "standard" }];
      if (label === "Fast") return [{ id, kind: "fast" }];
      if (label === "Ultrafast") return [{ id, kind: "ultrafast" }];
      return [];
    });
    const standard = choices.find((choice) => choice.kind === "standard");
    if (standard && choices.length > 1 && choices.length === serviceTier.options.length) {
      const value = getProviderOptionCurrentValue(serviceTier);
      const current = choices.find((choice) => choice.id === value) ?? standard;
      // A hidden Ultrafast stays listed only while it is the tier already in use.
      const visible = options.hideUltrafast
        ? choices.filter((choice) => choice.kind !== "ultrafast" || choice.id === current.id)
        : choices;
      return { id: serviceTier.id, choices: visible, current };
    }
  }

  const fastMode = descriptors.find(
    (descriptor) => descriptor.id === "fastMode" && descriptor.type === "boolean",
  );
  if (!fastMode) return null;
  const standard = { id: false, kind: "standard" } as const;
  const fast = { id: true, kind: "fast" } as const;
  return {
    id: fastMode.id,
    choices: [standard, fast],
    current: fastMode.currentValue === true ? fast : standard,
  };
}

export function withComposerSpeed(
  selection: ModelSelection | null,
  id: string,
  value: ProviderOptionSelection["value"],
): ReadonlyArray<ProviderOptionSelection> {
  return [...(selection?.options ?? []).filter((option) => option.id !== id), { id, value }];
}
