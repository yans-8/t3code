import type { MenuAction } from "@react-native-menu/menu";
import type { ComponentProps, ReactNode } from "react";
import { Pressable, ScrollView, View, type LayoutChangeEvent } from "react-native";

import { ProviderIcon, ProviderInstanceIcon } from "../../components/ProviderIcon";
import { AppText as Text } from "../../components/ui/AppText";
import { Chip } from "../../components/ui/Chip";
import { Menu } from "../../components/ui/Menu";
import { SymbolView } from "../../components/ui/AppSymbol";
import { cn } from "../../lib/cn";
import type { ModelOption } from "../../lib/modelOptions";

/** One setting of the picked model, shown as a chip the thumb can reach. */
export type ModelDockChip =
  | {
      readonly kind: "menu";
      readonly id: string;
      readonly label: string;
      /** The setting's name, which heads its menu. */
      readonly title: string;
      readonly accessibilityLabel: string;
      readonly actions: MenuAction[];
      readonly onAction: (actionId: string) => void;
    }
  | {
      readonly kind: "toggle";
      readonly id: string;
      readonly label: string;
      readonly value: boolean;
      readonly onToggle: () => void;
    };

/**
 * The model sheet's pinned summary: the pick (or the pending pick), its account and quota, its
 * settings as pull-down chips, and the check that confirms. Pinned above the search field so the
 * pick never scrolls out of view. While the keyboard is open it shrinks to the pick and the check.
 */
export function ModelSelectionDock(props: {
  readonly model: ModelOption | null;
  readonly quota: {
    readonly text: string;
    readonly low: boolean;
    readonly resets: string | null;
  } | null;
  readonly chips: ReadonlyArray<ModelDockChip>;
  /** The pick's account models, opened by pressing and holding the card. */
  readonly familyMenu?:
    | {
        readonly title: string;
        readonly actions: MenuAction[];
        readonly onAction: (actionId: string) => void;
      }
    | undefined;
  readonly changed: boolean;
  readonly compact: boolean;
  readonly bottom: number;
  readonly confirmLabel: string;
  readonly summaryLabel: string;
  readonly onConfirm: () => void;
  readonly onLayout: (event: LayoutChangeEvent) => void;
}) {
  const { model } = props;
  return (
    <View
      accessibilityRole="summary"
      accessibilityLabel={props.summaryLabel}
      className="absolute inset-x-3 gap-2 rounded-3xl border border-border-subtle bg-grouped-card px-3 pb-2 pt-3"
      style={{
        bottom: props.bottom,
        shadowColor: "#000",
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: 0.14,
        shadowRadius: 14,
        elevation: 8,
      }}
      onLayout={props.onLayout}
    >
      <View className="min-h-9 flex-row items-center gap-2">
        <FamilyMenu familyMenu={props.familyMenu} label={props.summaryLabel}>
          {model ? (
            model.providerBadge?.showBadge ? (
              <ProviderInstanceIcon
                provider={model.providerDriver}
                iconUrl={model.providerIconUrl}
                displayName={model.providerBadge.displayName}
                accentColor={model.providerBadge.accentColor}
                badgeText={model.providerBadge.badgeText}
                showBadge
                size={18}
              />
            ) : (
              <ProviderIcon
                iconUrl={model.providerIconUrl}
                provider={model.providerDriver}
                size={18}
              />
            )
          ) : null}
          <View className="min-w-0 flex-1 flex-row items-baseline gap-1.5">
            <Text className="shrink text-base font-t3-semibold text-foreground" numberOfLines={1}>
              {model?.label ?? ""}
            </Text>
            {model ? (
              <Text className="shrink text-sm text-foreground-muted" numberOfLines={1}>
                {model.providerLabel}
              </Text>
            ) : null}
          </View>
          {props.quota && !props.compact ? (
            <Text
              className={cn(
                "text-xs font-t3-medium",
                props.quota.low ? "text-danger-foreground" : "text-foreground-muted",
              )}
              numberOfLines={1}
            >
              {props.quota.text}
            </Text>
          ) : null}
        </FamilyMenu>
        {props.compact ? <ConfirmButton {...props} /> : null}
      </View>
      {props.quota?.resets && !props.compact ? (
        <Text className="-mt-1 pl-7 text-xs text-danger-foreground" numberOfLines={1}>
          {props.quota.resets}
        </Text>
      ) : null}
      {props.compact ? null : (
        <View className="flex-row items-center gap-2">
          <ScrollView
            horizontal
            className="flex-1"
            showsHorizontalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ alignItems: "center", gap: 8, paddingRight: 4 }}
          >
            {props.chips.map((chip) =>
              chip.kind === "menu" ? (
                <Menu
                  key={chip.id}
                  title={chip.title}
                  actions={chip.actions}
                  onPressAction={({ nativeEvent }) => chip.onAction(nativeEvent.event)}
                >
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={chip.accessibilityLabel}
                    className="min-h-11 justify-center"
                  >
                    <Chip label={chip.label} trailingIcon="chevron.down" />
                  </Pressable>
                </Menu>
              ) : (
                <Pressable
                  key={chip.id}
                  accessibilityRole="switch"
                  accessibilityLabel={chip.label}
                  accessibilityState={{ checked: chip.value }}
                  className="min-h-11 justify-center"
                  onPress={chip.onToggle}
                >
                  <Chip label={chip.label} selected={chip.value} />
                </Pressable>
              ),
            )}
          </ScrollView>
          <ConfirmButton {...props} />
        </View>
      )}
    </View>
  );
}

function ConfirmButton(props: {
  readonly changed: boolean;
  readonly confirmLabel: string;
  readonly onConfirm: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.confirmLabel}
      className={cn(
        "size-11 items-center justify-center rounded-full active:opacity-70",
        props.changed ? "bg-primary" : "bg-subtle-strong",
      )}
      onPress={props.onConfirm}
    >
      <SymbolView
        name="checkmark"
        size={18}
        tintColorClassName={props.changed ? "accent-primary-foreground" : "accent-icon"}
        type="monochrome"
        weight="semibold"
      />
    </Pressable>
  );
}

/** Press and hold opens the menu under the finger; sliding to a model and lifting picks it. */
function FamilyMenu(props: {
  readonly familyMenu: ComponentProps<typeof ModelSelectionDock>["familyMenu"];
  readonly label: string;
  readonly children: ReactNode;
}) {
  const row = <View className="min-w-0 flex-1 flex-row items-center gap-2">{props.children}</View>;
  if (!props.familyMenu) return row;
  const { familyMenu } = props;
  return (
    <Menu
      title={familyMenu.title}
      actions={familyMenu.actions}
      shouldOpenOnLongPress
      style={{ flex: 1, minWidth: 0 }}
      onPressAction={({ nativeEvent }) => familyMenu.onAction(nativeEvent.event)}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={props.label}
        className="min-h-11 justify-center"
      >
        {row}
      </Pressable>
    </Menu>
  );
}
