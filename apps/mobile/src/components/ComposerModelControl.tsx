import type {
  ModelSelection,
  ProviderDriverKind,
  ProviderOptionSelection,
} from "@t3tools/contracts";
import type { MenuAction } from "@react-native-menu/menu";
import { View } from "react-native";
import { useGT, useMessages } from "gt-react-native";
import {
  buildTraitsTriggerDisplay,
  getPromptControlledTraits,
  isReasoningControl,
} from "@t3tools/client-runtime/model-traits";
import type { ModelOption } from "../lib/modelOptions";
import type { HoldPreset } from "../features/threads/composer-hold-presets";
import { resolveProviderOptionDescriptors } from "../lib/providerOptions";
import { composerSpeed, withComposerSpeed } from "../lib/composerSpeed";
import { Menu } from "./ui/Menu";
import { AppText as Text } from "./ui/AppText";
import { ComposerInlineControl } from "./ComposerToolbar";
import { ProviderIcon, ProviderInstanceIcon, providerInstanceNameLabel } from "./ProviderIcon";
import { useHiddenModelOptions } from "../features/personal/hidden-model-options";

export function ComposerModelControl(props: {
  readonly modelOption: ModelOption | null;
  readonly selection: ModelSelection | null;
  readonly provider: ProviderDriverKind | undefined;
  readonly reportedSelection?: ModelSelection | null | undefined;
  readonly prompt: string;
  readonly surfaceColor: string;
  readonly disabled?: boolean;
  readonly size?: "regular" | "large";
  readonly iconOnly?: boolean;
  readonly speedDisabled: boolean;
  readonly onSpeedChange: (options: ReadonlyArray<ProviderOptionSelection>) => void;
  /** Whole picks (model and reasoning together) listed when the button is held. */
  readonly holdPresets?: ReadonlyArray<HoldPreset> | undefined;
  readonly onHoldSelectPreset?: ((preset: HoldPreset) => void) | undefined;
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const descriptors = resolveProviderOptionDescriptors({
    capabilities: props.modelOption?.capabilities,
    selections: props.selection?.options,
  });
  const { hideUltrafast } = useHiddenModelOptions();
  const speed = composerSpeed(descriptors, { hideUltrafast });
  const modelDescriptors = speed
    ? descriptors.filter((descriptor) => descriptor.id !== speed.id)
    : descriptors;
  const promptTraits = getPromptControlledTraits(modelDescriptors, props.prompt);
  const traitSummary = (options: typeof modelDescriptors) =>
    props.provider
      ? buildTraitsTriggerDisplay(
          {
            descriptors: options,
            primarySelectDescriptorId: promptTraits.primarySelectDescriptor?.id ?? null,
            ultrathinkPromptControlled: promptTraits.ultrathinkPromptControlled,
            modelSelection: props.selection,
            reportedModelSelection: props.reportedSelection,
          },
          m,
        ).label
      : "";
  const summary = traitSummary(modelDescriptors);
  const badge = props.modelOption?.providerBadge;
  const label = props.modelOption?.label ?? props.selection?.model ?? gt("Choose model");
  const providerNameLabel = badge
    ? providerInstanceNameLabel({
        provider: props.modelOption?.providerDriver,
        iconUrl: props.modelOption?.providerIconUrl,
        displayName: badge.displayName,
        showBadge: badge.showBadge,
      })
    : null;
  const shortLabel = props.modelOption?.shortName ?? label;
  // Press and hold, slide to a preset and lift to pick it; a tap still opens the settings sheet.
  const holdPresets = props.holdPresets ?? [];
  // A flat list of this account's presets, so holding, sliding and releasing is one gesture.
  const holdActions: MenuAction[] = props.onHoldSelectPreset
    ? holdPresets.map((preset): MenuAction => ({
        id: preset.id,
        title: preset.title,
        subtitle: preset.subtitle,
        state: preset.selected ? "on" : "off",
      }))
    : [];
  const onHoldAction = (id: string) => {
    const preset = holdPresets.find((candidate) => candidate.id === id);
    if (preset) props.onHoldSelectPreset?.(preset);
  };
  const speedControl = speed ? (
    <ComposerSpeedControl
      speed={speed}
      disabled={props.speedDisabled}
      size={props.size}
      onChange={(value) => props.onSpeedChange(withComposerSpeed(props.selection, speed.id, value))}
    />
  ) : null;
  const modelButton = (
    <ComposerInlineControl
      accessibilityLabel={[
        gt("Model and reasoning settings"),
        label,
        badge?.showBadge ? badge.displayName : null,
        traitSummary(modelDescriptors.filter(isReasoningControl)),
      ]
        .filter(Boolean)
        .join(", ")}
      size={props.size}
      disabled={props.disabled}
      emphasized
      renderIcon={(size) =>
        badge?.showBadge ? (
          <ProviderInstanceIcon
            iconUrl={props.modelOption?.providerIconUrl}
            provider={props.modelOption?.providerDriver}
            displayName={badge.displayName}
            accentColor={badge.accentColor}
            badgeText={badge.badgeText}
            showBadge
            surfaceColor={props.surfaceColor}
            size={size}
          />
        ) : (
          <ProviderIcon
            iconUrl={props.modelOption?.providerIconUrl}
            provider={props.modelOption?.providerDriver}
            size={size}
          />
        )
      }
      label={providerNameLabel ?? shortLabel}
      labelEllipsizeMode={providerNameLabel ? "middle" : undefined}
      iconOnly={props.iconOnly}
      suffixWidth={providerNameLabel ? 96 : undefined}
      suffix={
        providerNameLabel ? (
          <Text
            className={
              props.size === "large"
                ? "text-sm text-foreground-muted"
                : "text-xs text-foreground-muted"
            }
            numberOfLines={1}
          >
            {shortLabel}
            {summary ? ` · ${summary}` : ""}
          </Text>
        ) : summary ? (
          <Text
            className={
              props.size === "large"
                ? "text-sm text-foreground-muted"
                : "text-xs text-foreground-muted"
            }
            numberOfLines={1}
          >
            {summary}
          </Text>
        ) : undefined
      }
      maxWidth="100%"
      onPress={props.onPress}
    />
  );
  const heldModelButton =
    holdActions.length > 0 ? (
      <Menu
        title={gt("Presets")}
        actions={holdActions}
        shouldOpenOnLongPress
        onPressAction={({ nativeEvent }) => onHoldAction(nativeEvent.event)}
      >
        {modelButton}
      </Menu>
    ) : (
      modelButton
    );
  return (
    <View className="min-w-0 shrink flex-row items-center">
      <View className={props.iconOnly ? "shrink-0" : "min-w-0 shrink"}>{heldModelButton}</View>
      {speedControl}
    </View>
  );
}

function ComposerSpeedControl(props: {
  readonly speed: NonNullable<ReturnType<typeof composerSpeed>>;
  readonly disabled: boolean;
  readonly size?: "regular" | "large" | undefined;
  readonly onChange: (value: ProviderOptionSelection["value"]) => void;
}) {
  const gt = useGT();
  const { choices, current } = props.speed;
  const labels = {
    standard: gt("Standard", { $context: "model speed tier" }),
    fast: gt("Fast", { $context: "model speed tier" }),
    ultrafast: gt("Ultrafast", { $context: "model speed tier" }),
  };
  const alternate = choices.find((choice) => choice.id !== current.id);
  const hasMenu = choices.length > 2;
  const button = (
    <ComposerInlineControl
      size={props.size}
      icon={{ ios: current.kind === "standard" ? "bolt" : "bolt.fill", android: "bolt" }}
      iconOnly
      showChevron={false}
      label={gt("{speed} response speed", { speed: labels[current.kind] })}
      accessibilityHint={
        !hasMenu && alternate
          ? gt("Switch to {speed}", { speed: labels[alternate.kind] })
          : undefined
      }
      selected={current.kind !== "standard"}
      disabled={props.disabled}
      onPress={!hasMenu && alternate ? () => props.onChange(alternate.id) : undefined}
    />
  );
  return (
    <View className="shrink-0">
      {hasMenu && !props.disabled ? (
        <Menu
          actions={choices.map((choice) => ({
            id: String(choice.id),
            title: labels[choice.kind],
            state: current.id === choice.id ? "on" : "off",
          }))}
          onPressAction={({ nativeEvent }) => {
            const choice = choices.find(({ id }) => String(id) === nativeEvent.event);
            if (choice) props.onChange(choice.id);
          }}
        >
          {button}
        </Menu>
      ) : (
        button
      )}
    </View>
  );
}
