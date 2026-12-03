import type { ProviderDriverKind, ProviderOptionDescriptor } from "@t3tools/contracts";
import { getProviderOptionCurrentValue, normalizeRetiredSpeedChoice } from "@t3tools/shared/model";
import { msg, T } from "gt-react";
import { ZapIcon } from "lucide-react";
import { m, type MessageResolver } from "~/i18n/messages";
import { cn } from "~/lib/utils";
import { ComposerControlIcon, type ComposerControlSize } from "./ComposerControl";

export function getTraitsSpeedDisplay(
  descriptor: ProviderOptionDescriptor,
  resolve: MessageResolver = m,
): { label: string; speedIcon: "fast" | null } | null {
  if (descriptor.id === "fastMode" && descriptor.type === "boolean") {
    return {
      label:
        descriptor.currentValue === true
          ? resolve(msg("Fast", { $context: "model speed" }))
          : resolve(msg("Normal", { $context: "model speed" })),
      speedIcon: descriptor.currentValue === true ? "fast" : null,
    };
  }
  if (descriptor.id !== "serviceTier" || descriptor.type !== "select") {
    return null;
  }
  const current = getProviderOptionCurrentValue(descriptor);
  const currentValue =
    typeof current === "string" ? normalizeRetiredSpeedChoice(descriptor, current) : current;
  const fastTier = descriptor.options.find(({ label }) => label === "Fast");
  if (
    fastTier &&
    (currentValue === "default" || currentValue === "standard" || currentValue === fastTier.id)
  ) {
    return {
      label:
        descriptor.options.find(({ id }) => id === currentValue)?.label ??
        resolve(msg("Normal", { $context: "model speed" })),
      speedIcon: currentValue === fastTier.id ? "fast" : null,
    };
  }
  return null;
}

export function TraitsSpeedIcon({
  provider,
  size = "sm",
}: {
  provider: ProviderDriverKind;
  size?: ComposerControlSize;
}) {
  return (
    <>
      <ComposerControlIcon
        icon={ZapIcon}
        size={size}
        className={cn(
          "fill-current opacity-80",
          size === "xs"
            ? "text-current"
            : provider === "claudeAgent"
              ? "text-[#d97757]"
              : "text-foreground",
        )}
      />
      <span className="sr-only">
        <T>Fast mode on</T>
      </span>
    </>
  );
}
