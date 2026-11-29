import { MODEL_PRESET_NAME_MAX_LENGTH, type ModelPreset } from "@t3tools/contracts";
import { remainingPercent } from "@t3tools/shared/usageLimits";
import { T, useGT } from "gt-react";
import { memo, useState } from "react";
import { BookmarkIcon, BookmarkPlusIcon, CheckIcon, EllipsisIcon } from "lucide-react";

import { cn } from "~/lib/utils";
import type { ModelPresetState } from "../../modelPresets";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { ComboboxItem } from "../ui/combobox";
import { Kbd } from "../ui/kbd";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { composerFloatingLayerProps } from "./composerEventScope";
import { modelPickerPresetKey } from "./modelPickerKeys";
import { ProviderInstanceIcon } from "./ProviderInstanceIcon";

export type ModelPresetAction = "update" | "rename" | "move-up" | "move-down" | "delete";

/** A named preset in Favorites. Unavailable ones stay listed, with the reason, so they can be fixed. */
export const ModelPresetRow = memo(function ModelPresetRow(props: {
  index: number;
  preset: ModelPreset;
  state: ModelPresetState;
  isSelected: boolean;
  showInstanceBadge: boolean;
  canUpdate: boolean;
  isFirst: boolean;
  isLast: boolean;
  jumpLabel: string | null;
  onAction: (preset: ModelPreset, action: ModelPresetAction) => void;
}) {
  const gt = useGT();
  const { preset, state } = props;
  const [actionsOpen, setActionsOpen] = useState(false);
  const unavailable = state.kind === "unavailable";
  const detail = unavailable ? state.reason : state.summary;
  const limits = state.entry?.snapshot.usageLimits;
  const model = preset.modelSelection.model;
  const [now] = useState(Date.now);
  const applicableWindows = limits?.unavailable
    ? []
    : (limits?.windows ?? []).filter(
        (window) =>
          (window.modelIds === undefined || window.modelIds.includes(model)) &&
          (window.providerIds === undefined ||
            window.providerIds.includes(model.split("/")[0] ?? "")) &&
          (window.resetsAt === undefined || Date.parse(window.resetsAt) > now),
      );
  const quota =
    applicableWindows.length > 0 ? Math.min(...applicableWindows.map(remainingPercent)) : null;
  const row = (
    <ComboboxItem
      hideIndicator
      selectedFill={false}
      index={props.index}
      value={modelPickerPresetKey(preset.id)}
      disabled={unavailable}
      data-model-preset-row
      className={cn(
        "group relative w-full !min-w-0 max-w-full cursor-pointer",
        unavailable && "data-disabled:pointer-events-auto data-disabled:cursor-not-allowed",
      )}
    >
      {state.entry ? (
        <ProviderInstanceIcon
          driverKind={state.entry.driverKind}
          displayName={state.entry.displayName}
          accentColor={state.entry.accentColor}
          acpRegistryAgentId={state.entry.acpRegistryAgentId}
          acpRegistryIconUrl={state.entry.acpRegistryIconUrl}
          showBadge={props.showInstanceBadge}
          className="size-4"
          iconClassName="size-4"
          indicatorBackground="var(--popover)"
          badgeClassName="right-[-0.125rem] bottom-[-0.125rem] h-3 min-w-3 px-0.5 text-5xs"
        />
      ) : (
        <BookmarkIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      )}
      <div className="flex min-w-0 flex-1 flex-col text-left">
        <div className="flex min-w-0 items-center gap-2">
          <span className="min-w-0 truncate text-sm font-normal leading-snug">{preset.name}</span>
          {props.isSelected ? <CheckIcon className="size-3.5 shrink-0" aria-hidden="true" /> : null}
          {unavailable ? (
            <Badge variant="outline" size="sm">
              <T context="badge on a model preset that cannot be applied">Unavailable</T>
            </Badge>
          ) : null}
        </div>
        <span
          className="min-w-0 truncate text-xs leading-snug text-muted-foreground"
          onPointerEnter={(event) => {
            const text = event.currentTarget;
            text.title = text.scrollWidth > text.clientWidth ? detail : "";
          }}
        >
          {detail}
        </span>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        {/* React events from the menu's portal bubble to the row, which would take them as picking
            the preset. */}
        <span
          className="contents"
          onClick={(event) => event.stopPropagation()}
          onKeyDown={(event) => event.stopPropagation()}
        >
          {/* Not modal: a modal menu would cover the picker, so the next click there would only close it. */}
          <Menu modal={false} open={actionsOpen} onOpenChange={setActionsOpen}>
            <MenuTrigger
              render={
                <Button
                  size="icon-xs"
                  variant="ghost-muted"
                  // The row takes the trigger's own press, so the click opens the menu itself.
                  onClick={() => setActionsOpen(true)}
                  aria-label={gt("Preset actions: {name}", { name: preset.name })}
                />
              }
            >
              <EllipsisIcon className="size-3.5 opacity-0 group-hover:opacity-100 group-data-highlighted:opacity-100 in-focus-visible:opacity-100 in-data-popup-open:opacity-100 pointer-coarse:opacity-100 sm:size-3" />
            </MenuTrigger>
            <MenuPopup align="end" {...composerFloatingLayerProps}>
              <MenuItem
                disabled={!props.canUpdate}
                onClick={() => props.onAction(preset, "update")}
              >
                <T>Update to current selection</T>
              </MenuItem>
              <MenuItem onClick={() => props.onAction(preset, "rename")}>
                <T>Rename…</T>
              </MenuItem>
              <MenuItem disabled={props.isFirst} onClick={() => props.onAction(preset, "move-up")}>
                <T>Move up</T>
              </MenuItem>
              <MenuItem disabled={props.isLast} onClick={() => props.onAction(preset, "move-down")}>
                <T>Move down</T>
              </MenuItem>
              <MenuSeparator />
              <MenuItem variant="destructive" onClick={() => props.onAction(preset, "delete")}>
                <T>Delete preset</T>
              </MenuItem>
            </MenuPopup>
          </Menu>
        </span>
        {quota === null ? null : (
          <span className="text-xs tabular-nums text-muted-foreground">
            {gt("{remaining}% left", { remaining: quota })}
          </span>
        )}
        {props.jumpLabel ? <Kbd>{props.jumpLabel}</Kbd> : null}
      </div>
    </ComboboxItem>
  );
  if (!unavailable) return row;
  return <SharedTooltipTrigger render={row} label={state.reason} side="left" align="center" />;
});

export type ModelPresetNaming =
  | { readonly mode: "create" }
  | { readonly mode: "rename"; readonly preset: ModelPreset };

/** Saves the current pick as a preset, or names one; sits under the Favorites list. */
export function ModelPresetFooter(props: {
  naming: ModelPresetNaming | null;
  /** Null when there is no single pick to save, such as while several models are picked. */
  saveDisabledReason: string | null;
  onStartCreate: () => void;
  onSubmit: (name: string) => void;
  onCancel: () => void;
}) {
  const gt = useGT();
  if (!props.naming) {
    const button = (
      <Button
        size="xs"
        variant="ghost"
        disabled={props.saveDisabledReason !== null}
        onClick={props.onStartCreate}
        data-model-preset-save
      >
        <BookmarkPlusIcon aria-hidden="true" />
        <T>Save current as preset…</T>
      </Button>
    );
    return (
      <div className="flex shrink-0 items-center border-t border-border/70 px-2 py-1.5">
        {props.saveDisabledReason ? (
          <SharedTooltipTrigger
            render={<span className="inline-flex" />}
            label={props.saveDisabledReason}
          >
            {button}
          </SharedTooltipTrigger>
        ) : (
          button
        )}
      </div>
    );
  }
  return (
    <ModelPresetNameForm
      key={props.naming.mode === "rename" ? props.naming.preset.id : "create"}
      initialName={props.naming.mode === "rename" ? props.naming.preset.name : ""}
      submitLabel={props.naming.mode === "rename" ? gt("Rename") : gt("Save")}
      onSubmit={props.onSubmit}
      onCancel={props.onCancel}
    />
  );
}

function ModelPresetNameForm(props: {
  initialName: string;
  submitLabel: string;
  onSubmit: (name: string) => void;
  onCancel: () => void;
}) {
  const gt = useGT();
  const [name, setName] = useState(props.initialName);
  const trimmed = name.trim();
  return (
    <form
      className="flex shrink-0 items-center gap-1.5 border-t border-border/70 px-2 py-1.5"
      onSubmit={(event) => {
        event.preventDefault();
        if (trimmed) props.onSubmit(trimmed);
      }}
    >
      <Input
        size="sm"
        autoFocus
        value={name}
        maxLength={MODEL_PRESET_NAME_MAX_LENGTH}
        placeholder={gt("Preset name")}
        aria-label={gt("Preset name")}
        onChange={(event) => setName(event.target.value)}
        onKeyDown={(event) => {
          // The picker's own keys (Escape closes it, arrows move its list) stay out of the field.
          event.stopPropagation();
          if (event.key === "Escape") {
            event.preventDefault();
            props.onCancel();
          }
        }}
        onMouseDown={(event) => event.stopPropagation()}
        onTouchStart={(event) => event.stopPropagation()}
      />
      <Button size="xs" type="submit" disabled={!trimmed}>
        {props.submitLabel}
      </Button>
      <Button size="xs" variant="ghost" type="button" onClick={props.onCancel}>
        <T>Cancel</T>
      </Button>
    </form>
  );
}
