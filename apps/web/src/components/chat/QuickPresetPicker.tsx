import { useAtomValue } from "@effect/atom-react";
import {
  type EnvironmentId,
  type ModelPreset,
  type ProviderInstanceId,
  type ResolvedKeybindingsConfig,
} from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";
import { ArrowDownIcon, ArrowUpIcon, CheckIcon, ChevronRightIcon } from "lucide-react";
import { useLayoutEffect, useState } from "react";

import { isCommandPaletteOpen } from "../../commandPaletteBus";
import { useUpdateEnvironmentModelPresets } from "../../hooks/useSettings";
import { modelPickerJumpIndexFromCommand, resolveShortcutCommand } from "../../keybindings";
import { announce } from "../../lib/announce";
import { cn } from "../../lib/utils";
import { registerModelPickerContent } from "../../modelPickerVisibility";
import { moveModelPreset, resolveModelPresetState } from "../../modelPresets";
import type { ProviderInstanceEntry } from "../../providerInstances";
import { primaryServerKeybindingsAtom } from "../../state/server";
import { Button } from "../ui/button";
import { Kbd } from "../ui/kbd";
import { PopoverTitle } from "../ui/popover";
import { modelJumpLabelsByKey, WindowKeyDownListener } from "./ModelPickerContent";

type PresetMove = { id: string; direction: -1 | 1 };

export function QuickPresetPicker(props: {
  readonly environmentId: EnvironmentId | null;
  readonly presets: readonly ModelPreset[];
  readonly selectedPresetId?: string | undefined;
  readonly entries: readonly ProviderInstanceEntry[];
  readonly keybindings?: ResolvedKeybindingsConfig | undefined;
  readonly terminalOpen: boolean;
  readonly getModelDisabledReason?:
    | ((instanceId: ProviderInstanceId, model: string) => string | null)
    | undefined;
  readonly onApply: (preset: ModelPreset) => void;
  readonly onShowAll: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const serverKeybindings = useAtomValue(primaryServerKeybindingsAtom);
  const keybindings = props.keybindings ?? serverKeybindings;
  const updatePresets = useUpdateEnvironmentModelPresets(props.environmentId);
  const [edit, setEdit] = useState<{
    readonly base: readonly ModelPreset[];
    readonly moves: readonly PresetMove[];
  } | null>(null);
  const [saving, setSaving] = useState(false);
  const applyMoves = (presets: readonly ModelPreset[], pending: readonly PresetMove[]) =>
    pending.reduce((ordered, move) => moveModelPreset(ordered, move.id, move.direction), presets);
  const presets = edit ? applyMoves(edit.base, edit.moves) : props.presets;
  const move = (id: string, direction: -1 | 1) => {
    setEdit((current) => current && { ...current, moves: [...current.moves, { id, direction }] });
  };
  const rows = presets.map((preset) => ({
    preset,
    state: resolveModelPresetState({
      preset,
      entries: props.entries,
      getModelDisabledReason: props.getModelDisabledReason,
      resolve: messages,
    }),
  }));
  const labels = modelJumpLabelsByKey(
    presets.map((preset) => preset.id),
    keybindings,
    props.terminalOpen,
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- gives the open preset menu ownership of model-picker shortcuts
  useLayoutEffect(() => registerModelPickerContent(), []);

  const apply = (row: (typeof rows)[number] | undefined) => {
    if (edit || row?.state.kind !== "ready") return;
    props.onApply(row.preset);
    announce(gt("Preset: {name}", { name: row.preset.name }), "model-picker");
  };
  const saveOrder = async () => {
    if (!edit?.moves.length) {
      setEdit(null);
      return;
    }
    setSaving(true);
    const result = await updatePresets((latest) => applyMoves(latest, edit.moves));
    setSaving(false);
    if (result?._tag === "Success") setEdit(null);
  };

  return (
    <div
      className="flex w-80 max-w-[calc(100vw-2rem)] flex-col"
      data-model-picker-content="true"
      onKeyDown={(event) => {
        if (edit || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
        const buttons = Array.from(
          event.currentTarget.querySelectorAll<HTMLElement>("[data-quick-preset]:not(:disabled)"),
        );
        if (!buttons.length) return;
        const index = buttons.indexOf(event.target as HTMLElement);
        const next =
          event.key === "ArrowDown" ? index + 1 : index < 0 ? buttons.length - 1 : index - 1;
        event.preventDefault();
        buttons[(next + buttons.length) % buttons.length]?.focus();
      }}
    >
      <WindowKeyDownListener
        onKeyDown={(event) => {
          if (
            event.defaultPrevented ||
            event.repeat ||
            event.isComposing ||
            event.keyCode === 229 ||
            isCommandPaletteOpen()
          )
            return;
          const command = resolveShortcutCommand(event, keybindings, {
            platform: navigator.platform,
            context: {
              terminalFocus: false,
              terminalOpen: props.terminalOpen,
              modelPickerOpen: true,
            },
          });
          if (
            !edit &&
            (command === "modelPicker.previousProvider" || command === "modelPicker.nextProvider")
          ) {
            event.preventDefault();
            event.stopPropagation();
            props.onShowAll();
            return;
          }
          const slot = modelPickerJumpIndexFromCommand(command ?? "");
          if (slot === null) return;
          event.preventDefault();
          event.stopPropagation();
          apply(rows[slot]);
        }}
      />
      <div className="flex min-h-8 items-center justify-between gap-2 px-2 py-1">
        <PopoverTitle>
          <T>My presets</T>
        </PopoverTitle>
        {edit ? (
          <div className="flex items-center gap-1">
            <Button size="xs" variant="ghost" disabled={saving} onClick={() => setEdit(null)}>
              <T>Cancel</T>
            </Button>
            <Button
              size="xs"
              variant="secondary"
              disabled={saving}
              onClick={() => void saveOrder()}
            >
              <T>Done</T>
            </Button>
          </div>
        ) : presets.length > 1 ? (
          <Button
            size="xs"
            variant="ghost"
            onClick={() => setEdit({ base: props.presets, moves: [] })}
          >
            <T>Reorder</T>
          </Button>
        ) : null}
      </div>
      <div className="flex min-w-0 flex-col gap-0.5 px-1 pb-1">
        {rows.map((row, index) => {
          const { preset, state } = row;
          const selected = preset.id === props.selectedPresetId;
          const detail = state.kind === "ready" ? state.summary : state.reason;
          const jumpLabel = labels.get(preset.id);
          const contents = (
            <>
              <span className="flex w-4 shrink-0 justify-center">
                {selected ? <CheckIcon aria-hidden="true" className="size-3.5" /> : null}
              </span>
              <span className="min-w-0 flex-1 text-start">
                <span className="block truncate text-sm leading-snug font-medium">
                  {preset.name}
                </span>
                <span className="block truncate text-xs leading-snug text-muted-foreground">
                  {detail}
                </span>
              </span>
              {jumpLabel ? <Kbd>{jumpLabel}</Kbd> : null}
            </>
          );
          return edit ? (
            <div key={preset.id} className="flex min-h-10 items-center gap-2 px-2">
              {contents}
              <div className="flex shrink-0 gap-0.5">
                <Button
                  size="icon-xs"
                  variant="ghost-muted"
                  aria-label={gt("Move {name} up", { name: preset.name })}
                  disabled={saving || index === 0}
                  onClick={() => move(preset.id, -1)}
                >
                  <ArrowUpIcon />
                </Button>
                <Button
                  size="icon-xs"
                  variant="ghost-muted"
                  aria-label={gt("Move {name} down", { name: preset.name })}
                  disabled={saving || index === rows.length - 1}
                  onClick={() => move(preset.id, 1)}
                >
                  <ArrowDownIcon />
                </Button>
              </div>
            </div>
          ) : (
            <button
              key={preset.id}
              type="button"
              aria-pressed={selected}
              disabled={state.kind !== "ready"}
              data-quick-preset
              onClick={() => apply(row)}
              className={cn(
                "flex min-h-10 w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-popover-foreground outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60",
                selected && "bg-accent",
              )}
            >
              {contents}
            </button>
          );
        })}
      </div>
      {!edit ? (
        <div className="grid border-t border-border/70 p-1">
          <button
            type="button"
            onClick={props.onShowAll}
            className="flex min-h-8 cursor-pointer items-center justify-between rounded-md px-2 text-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          >
            <T>All models…</T>
            <ChevronRightIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
          </button>
        </div>
      ) : null}
    </div>
  );
}
