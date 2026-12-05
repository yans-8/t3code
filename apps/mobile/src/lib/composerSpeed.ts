import type {
  ModelSelection,
  ProviderOptionDescriptor,
  ProviderOptionSelection,
} from "@t3tools/contracts";
import { getProviderOptionCurrentValue } from "@t3tools/shared/model";

type SpeedChoice = {
  readonly id: ProviderOptionSelection["value"];
  readonly kind: "standard" | "fast";
};

export function composerSpeed(descriptors: ReadonlyArray<ProviderOptionDescriptor>): {
  readonly id: string;
  readonly choices: ReadonlyArray<SpeedChoice>;
  readonly current: SpeedChoice;
} | null {
  const serviceTier = descriptors.find(
    (descriptor) =>
      (descriptor.id === "serviceTier" || descriptor.id === "speed" || descriptor.id === "fast") &&
      descriptor.type === "select",
  );
  if (serviceTier?.type === "select") {
    const choices = serviceTier.options.flatMap<SpeedChoice>(({ id, label }) => {
      if (id === "default" || id === "standard" || label === "Standard") {
        return [{ id, kind: "standard" }];
      }
      if (id === "priority" || id === "fast" || label === "Fast") return [{ id, kind: "fast" }];
      return [];
    });
    const standard = choices.find((choice) => choice.kind === "standard");
    if (
      standard &&
      choices.length > 0 &&
      choices.length <= 2 &&
      choices.length === serviceTier.options.length
    ) {
      const value = getProviderOptionCurrentValue(serviceTier);
      const current = choices.find((choice) => choice.id === value) ?? standard;
      return { id: serviceTier.id, choices, current };
    }
  }

  const fastMode = descriptors.find(
    (descriptor) =>
      (descriptor.id === "fastMode" || descriptor.id === "fast") && descriptor.type === "boolean",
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

/** Speed controls belong to the bolt even when the provider only advertises Standard. */
export function composerModelDescriptors(descriptors: ReadonlyArray<ProviderOptionDescriptor>) {
  return descriptors.filter((descriptor) => composerSpeed([descriptor]) === null);
}
