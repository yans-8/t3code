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
} from "@t3tools/client-runtime/model-traits";
import type { ModelOption } from "../lib/modelOptions";
import {
  applyProviderOptionSelection,
  resolveProviderOptionDescriptors,
} from "../lib/providerOptions";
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
  /** Same-account models listed when the button is held; omitted where the model cannot change. */
  readonly holdModels?: ReadonlyArray<ModelOption> | undefined;
  readonly onHoldSelectModel?: ((option: ModelOption) => void) | undefined;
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
  const summary = props.provider
    ? buildTraitsTriggerDisplay(
        {
          descriptors: modelDescriptors,
          primarySelectDescriptorId: promptTraits.primarySelectDescriptor?.id ?? null,
          ultrathinkPromptControlled: promptTraits.ultrathinkPromptControlled,
          modelSelection: props.selection,
          reportedModelSelection: props.reportedSelection,
        },
        m,
      ).label
    : "";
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
  // Press and hold: the account's models, then the reasoning levels of the model shown. Slide and
  // lift to pick; a tap still opens the full settings sheet.
  const primarySelect = modelDescriptors.find(
    (descriptor) =>
      descriptor.type === "select" && descriptor.id === promptTraits.primarySelectDescriptor?.id,
  );
  const reasoningChoices =
    primarySelect?.type === "select" && !promptTraits.ultrathinkPromptControlled
      ? primarySelect.options.map((option) => ({
          id: option.id,
          label: option.label,
          selected: option.id === primarySelect.currentValue,
        }))
      : [];
  const holdModels = (props.holdModels ?? []).filter(
    (option) =>
      option.key === props.modelOption?.key ||
      (!option.isUnavailable && !option.isHidden && !option.isLegacy),
  );
  const holdActions: MenuAction[] = [
    ...(holdModels.length > 1 && props.onHoldSelectModel
      ? [
          {
            id: "section:model",
            title: props.modelOption?.providerLabel ?? "",
            displayInline: true,
            subactions: holdModels.map((option): MenuAction => ({
              id: `model:${option.key}`,
              title: option.label,
              state: option.key === props.modelOption?.key ? "on" : "off",
            })),
          } satisfies MenuAction,
        ]
      : []),
    ...(primarySelect && reasoningChoices.length > 1
      ? [
          {
            id: "section:reasoning",
            title: primarySelect.label,
            displayInline: true,
            subactions: reasoningChoices.map((choice): MenuAction => ({
              id: `option:${choice.id}`,
              title: choice.label,
              state: choice.selected ? "on" : "off",
            })),
          } satisfies MenuAction,
        ]
      : []),
  ];
  const onHoldAction = (id: string) => {
    if (id.startsWith("option:") && primarySelect) {
      const next = applyProviderOptionSelection(descriptors, {
        id: primarySelect.id,
        value: id.slice("option:".length),
      });
      if (next) props.onSpeedChange(next);
      return;
    }
    const option = holdModels.find((candidate) => `model:${candidate.key}` === id);
    if (option) props.onHoldSelectModel?.(option);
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
        summary,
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
        title={label}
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
