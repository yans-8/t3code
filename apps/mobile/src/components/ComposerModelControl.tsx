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
import { composerModelDescriptors, composerSpeed, withComposerSpeed } from "../lib/composerSpeed";
import { Menu } from "./ui/Menu";
import { AppText as Text } from "./ui/AppText";
import { SymbolView } from "./ui/AppSymbol";
import { ComposerInlineControl } from "./ComposerToolbar";
import { ProviderIcon, ProviderInstanceIcon, providerInstanceNameLabel } from "./ProviderIcon";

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
  /**
   * One icon button: no chevron, and speed moves from its own bolt button into the hold menu
   * (and the model sheet); a small bolt on the icon shows when Fast is on.
   */
  readonly compact?: boolean;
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
  const speed = composerSpeed(descriptors);
  const modelDescriptors = composerModelDescriptors(descriptors);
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
  const label = props.modelOption?.label ?? props.selection?.model ?? gt`Choose model`;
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
  const speedAlternate = speed?.choices.find((choice) => choice.id !== speed.current.id);
  const fastOn = speed?.current.kind === "fast";
  const speedAction: MenuAction | null =
    props.compact && speed && speedAlternate
      ? {
          id: SPEED_ACTION_ID,
          title: gt`Fast mode`,
          image: "bolt",
          state: fastOn ? "on" : "off",
          ...(props.speedDisabled ? { attributes: { disabled: true } } : {}),
        }
      : null;
  const menuActions = speedAction ? [speedAction, ...holdActions] : holdActions;
  const onHoldAction = (id: string) => {
    if (id === SPEED_ACTION_ID) {
      if (speed && speedAlternate && !props.speedDisabled) {
        props.onSpeedChange(withComposerSpeed(props.selection, speed.id, speedAlternate.id));
      }
      return;
    }
    const preset = holdPresets.find((candidate) => candidate.id === id);
    if (preset) props.onHoldSelectPreset?.(preset);
  };
  const speedControl =
    speed && !props.compact ? (
      <ComposerSpeedControl
        speed={speed}
        disabled={props.speedDisabled}
        size={props.size}
        onChange={(value) =>
          props.onSpeedChange(withComposerSpeed(props.selection, speed.id, value))
        }
      />
    ) : null;
  const providerIcon = (size: number) =>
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
    );
  const modelButton = (
    <ComposerInlineControl
      accessibilityLabel={[
        gt`Model and reasoning settings`,
        label,
        badge?.showBadge ? badge.displayName : null,
        traitSummary(modelDescriptors.filter(isReasoningControl)),
        props.compact && fastOn ? gt`Fast mode on` : null,
      ]
        .filter(Boolean)
        .join(", ")}
      size={props.size}
      disabled={props.disabled}
      emphasized
      renderIcon={(size) =>
        props.compact && fastOn ? (
          <View style={{ width: size, height: size }}>
            {providerIcon(size)}
            <View
              className="absolute -right-1.5 -top-1.5 rounded-full p-px"
              style={{ backgroundColor: props.surfaceColor }}
            >
              <SymbolView
                name={{ ios: "bolt.fill", android: "bolt" }}
                size={Math.round(size * 0.5)}
                tintColorClassName="accent-fast-speed"
                type="monochrome"
              />
            </View>
          </View>
        ) : (
          providerIcon(size)
        )
      }
      label={providerNameLabel ?? shortLabel}
      labelEllipsizeMode={providerNameLabel ? "middle" : undefined}
      iconOnly={props.compact || props.iconOnly}
      showChevron={props.compact ? false : undefined}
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
    menuActions.length > 0 ? (
      <Menu
        title={gt`Presets`}
        actions={menuActions}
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
      <View className={props.compact || props.iconOnly ? "shrink-0" : "min-w-0 shrink"}>
        {heldModelButton}
      </View>
      {speedControl}
    </View>
  );
}

const SPEED_ACTION_ID = "composer-speed-toggle";

function ComposerSpeedControl(props: {
  readonly speed: NonNullable<ReturnType<typeof composerSpeed>>;
  readonly disabled: boolean;
  readonly size?: "regular" | "large" | undefined;
  readonly onChange: (value: ProviderOptionSelection["value"]) => void;
}) {
  const gt = useGT();
  const { choices, current } = props.speed;
  const labels = {
    standard: gt({ context: "model speed tier" })`Standard`,
    fast: gt({ context: "model speed tier" })`Fast`,
  };
  const alternate = choices.find((choice) => choice.id !== current.id);
  return (
    <View className="shrink-0">
      <ComposerInlineControl
        size={props.size}
        icon={{ ios: current.kind === "standard" ? "bolt" : "bolt.fill", android: "bolt" }}
        iconOnly
        showChevron={false}
        label={gt`${{ speed: labels[current.kind] }} response speed`}
        accessibilityHint={
          alternate ? gt`Switch to ${{ speed: labels[alternate.kind] }}` : undefined
        }
        selected={current.kind !== "standard"}
        {...(current.kind !== "standard" ? { tone: "fast" as const } : {})}
        disabled={props.disabled}
        onPress={alternate ? () => props.onChange(alternate.id) : undefined}
      />
    </View>
  );
}
