import { providerInstancePickerBadge } from "@t3tools/client-runtime/state/provider-instance-display";
import { useAtomValue } from "@effect/atom-react";
import { Link } from "@tanstack/react-router";
import {
  ProviderInstanceId,
  type EnvironmentId,
  type ModelPreset,
  type ModelSelection,
  type ResolvedKeybindingsConfig,
} from "@t3tools/contracts";
import { modelSelectionsEqual } from "@t3tools/shared/model";
import * as Schema from "effect/Schema";
import { T, useGT, useLocale, useMessages } from "gt-react";
import { ArrowDownIcon, ArrowUpIcon, CheckIcon, ChevronRightIcon } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";

import { isCommandPaletteOpen } from "../../commandPaletteBus";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useUpdateEnvironmentModelPresets } from "../../hooks/useSettings";
import { modelPickerJumpIndexFromCommand, resolveShortcutCommand } from "../../keybindings";
import { announce } from "../../lib/announce";
import { cn } from "../../lib/utils";
import { registerModelPickerContent } from "../../modelPickerVisibility";
import {
  applyComposerPreset,
  modelPresetMode,
  modelPresetSlots,
  moveModelPreset,
  resolveModelPresetState,
  withoutComposerSpeed,
} from "../../modelPresets";
import { shouldShowInstanceBadge, type ProviderInstanceEntry } from "../../providerInstances";
import { primaryServerKeybindingsAtom } from "../../state/server";
import { providerClients } from "../settings/providerDriverMeta";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Button } from "../ui/button";
import { Kbd } from "../ui/kbd";
import { PopoverTitle } from "../ui/popover";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { capacityDeadlineLabel, capacityPaceLabel, capacityReason } from "../usage/capacityCopy";
import { isCapacityCandidate, rankModelPresetAccounts } from "../usage/recommendModelPreset";
import { composerFloatingLayerProps } from "./composerEventScope";
import { modelJumpLabelsByKey, WindowKeyDownListener } from "./ModelPickerContent";
import { ProviderInstanceIcon } from "./ProviderInstanceIcon";

const PresetPickerPreferences = Schema.Struct({
  provider: Schema.NullOr(Schema.String),
  accounts: Schema.Record(Schema.String, ProviderInstanceId),
});
const DEFAULT_PREFERENCES = { provider: null, accounts: {} };
const RECOMMENDED = "recommended";
const MODES = ["quick", "build", "deep build"];

type PresetMove = { id: string; direction: -1 | 1 };

// Long enough to cross the row on the way up to the presets, short enough to feel like a submenu.
const SHOW_ALL_HOVER_DELAY_MS = 220;

export function QuickPresetPicker(props: {
  readonly environmentId: EnvironmentId | null;
  readonly presets: readonly ModelPreset[];
  readonly activeInstanceId: ProviderInstanceId;
  readonly selectedPresetId?: string | undefined;
  readonly currentSelection?: ModelSelection | null | undefined;
  readonly defaultSelection?: ModelSelection | null | undefined;
  readonly entries: readonly ProviderInstanceEntry[];
  readonly keybindings?: ResolvedKeybindingsConfig | undefined;
  readonly terminalOpen: boolean;
  readonly getModelDisabledReason?:
    | ((instanceId: ProviderInstanceId, model: string) => string | null)
    | undefined;
  readonly onApply: (preset: ModelPreset, usePresetSpeed?: true) => void;
  readonly preservePresetSpeed?: boolean | undefined;
  readonly catalogOpen: boolean;
  readonly onShowAll: (source: "hover" | "activate", scope: ProviderInstanceId | null) => void;
  /** The account the preset menu names, so the model columns can skip their Account step. */
  readonly onScopeChange?: ((scope: ProviderInstanceId | null) => void) | undefined;
  readonly onAdvanced: () => void;
}) {
  const gt = useGT();
  const locale = useLocale();
  const capacityDisclosureGroup = useId();
  const hoverTimer = useRef<number | undefined>(undefined);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels a pending hover-intent timer when the menu closes
  useEffect(() => () => window.clearTimeout(hoverTimer.current), []);
  const messages = useMessages();
  const serverKeybindings = useAtomValue(primaryServerKeybindingsAtom);
  const keybindings = props.keybindings ?? serverKeybindings;
  const updatePresets = useUpdateEnvironmentModelPresets(props.environmentId);
  const [preferences, setPreferences] = useLocalStorage(
    `t3code.quickPresetPicker.${props.environmentId ?? "local"}`,
    DEFAULT_PREFERENCES,
    PresetPickerPreferences,
  );
  const [edit, setEdit] = useState<{
    readonly base: readonly ModelPreset[];
    readonly moves: readonly PresetMove[];
  } | null>(null);
  const [saving, setSaving] = useState(false);
  const slots = modelPresetSlots(edit?.base ?? props.presets, props.entries);
  const [now] = useState(Date.now);
  const hasModes = MODES.every((name) => slots.some((slot) => modelPresetMode(slot.name) === name));
  const recommended =
    hasModes && (preferences.provider === null || preferences.provider === RECOMMENDED);
  const mappedDrivers = new Set(slots.flatMap((slot) => [...slot.variants.keys()]));
  const activeInstance = props.entries.find(
    ({ instanceId }) => instanceId === props.activeInstanceId,
  );
  const providers = [
    ...new Set(
      props.entries
        .filter(
          ({ driverKind, enabled }) =>
            enabled &&
            (mappedDrivers.has(driverKind) ||
              driverKind === "codex" ||
              driverKind === "claudeAgent"),
        )
        .map(({ driverKind }) => driverKind),
    ),
  ];
  const provider =
    providers.find((driver) => driver === preferences.provider) ??
    providers.find((driver) => driver === activeInstance?.driverKind) ??
    providers.find((driver) => mappedDrivers.has(driver)) ??
    providers[0];
  const rememberedAccount = provider === undefined ? undefined : preferences.accounts[provider];
  const accounts = orderedPresetAccounts(props.entries, providers).filter(
    ({ driverKind, enabled, instanceId }) =>
      driverKind === provider && (enabled || instanceId === rememberedAccount),
  );
  // One menu: Recommended, then every account, so a provider never needs a second account picker.
  const menuAccounts = orderedPresetAccounts(props.entries, providers).filter(
    ({ enabled, instanceId }) => enabled || instanceId === rememberedAccount,
  );
  const accountMenuLabel = (entry: ProviderInstanceEntry) =>
    menuAccounts.filter(({ driverKind }) => driverKind === entry.driverKind).length > 1
      ? entry.displayName
      : (providerClients.get(entry.driverKind)?.label ?? entry.displayName);
  const account =
    accounts.find(({ instanceId }) => instanceId === rememberedAccount) ??
    accounts.find(({ instanceId }) => instanceId === props.activeInstanceId) ??
    accounts[0];
  const providerLabel = provider ? (providerClients.get(provider)?.label ?? provider) : "";
  const scope = recommended ? null : (account?.instanceId ?? null);
  const chooseAccount = (value: string) => {
    if (value === RECOMMENDED) {
      if (recommended) return;
      setPreferences((previous) => ({ ...previous, provider: RECOMMENDED }));
      props.onScopeChange?.(null);
      return;
    }
    const entry = props.entries.find(({ instanceId }) => instanceId === value);
    if (!entry) return;
    setPreferences((previous) => ({
      provider: entry.driverKind,
      accounts: { ...previous.accounts, [entry.driverKind]: entry.instanceId },
    }));
    props.onScopeChange?.(entry.instanceId);
  };
  // Keyboard account switching walks the same list the account menu shows, wrapping at the ends.
  const accountChoices = [
    ...(hasModes ? [RECOMMENDED] : []),
    ...menuAccounts.map(({ instanceId }) => instanceId as string),
  ];
  const canCycleAccounts = accountChoices.length > 1 && (hasModes || menuAccounts.length > 1);
  const cycleAccount = (direction: -1 | 1) => {
    const currentValue = recommended ? RECOMMENDED : (account?.instanceId ?? "");
    const index = accountChoices.indexOf(currentValue);
    const next =
      accountChoices[(index + direction + accountChoices.length) % accountChoices.length];
    if (next) chooseAccount(next);
  };
  const applyMoves = (base: Readonly<typeof slots>, moves: readonly PresetMove[]) =>
    moves.reduce((ordered, move) => moveModelPreset(ordered, move.id, move.direction), base);
  const ordered = edit ? applyMoves(slots, edit.moves) : slots;
  const move = (id: string, direction: -1 | 1) => {
    setEdit((current) => current && { ...current, moves: [...current.moves, { id, direction }] });
  };
  const resolve = (preset: ModelPreset) =>
    resolveModelPresetState({
      preset,
      entries: props.entries,
      getModelDisabledReason: props.getModelDisabledReason,
      resolve: messages,
    });
  const defaultSelection = props.defaultSelection;
  const defaultEntry = props.entries.find(
    ({ instanceId }) => instanceId === defaultSelection?.instanceId,
  );
  const rows = ordered.map((slot) => {
    const selectionForPicker = (preset: ModelPreset) =>
      props.preservePresetSpeed
        ? preset
        : { ...preset, modelSelection: withoutComposerSpeed(preset.modelSelection) };
    const mode = modelPresetMode(slot.name);
    const isMode = mode !== null;
    if (recommended && isMode) {
      const ranked = rankModelPresetAccounts(
        {
          ...slot,
          variants: new Map(
            [...slot.variants].map(([driver, preset]) => [driver, selectionForPicker(preset)]),
          ),
        },
        props.entries,
        now,
        props.getModelDisabledReason,
        messages,
      );
      const choices = ranked.filter((row) => isCapacityCandidate(row));
      if (defaultSelection && defaultEntry) {
        const variant = slot.variants.get(defaultEntry.driverKind);
        const preset =
          mode === "build"
            ? {
                ...variant,
                id: variant?.id ?? slot.id,
                name: slot.name,
                modelSelection: defaultSelection,
              }
            : variant && {
                ...variant,
                modelSelection: applyComposerPreset(
                  { ...variant.modelSelection, instanceId: defaultEntry.instanceId },
                  defaultSelection,
                  props.entries,
                ),
              };
        const state = preset ? resolve(preset) : null;
        if (
          preset &&
          state?.kind === "ready" &&
          !ranked.some(
            ({ duplicate, entry }) =>
              duplicate && entry.instanceId === preset.modelSelection.instanceId,
          )
        ) {
          return { slot, preset, state, choices, recommended: true, usePresetSpeed: true as const };
        }
      }
      const recommendation = choices[0]?.route;
      return {
        slot,
        preset: recommendation?.preset,
        state: recommendation?.state ?? null,
        choices,
        recommended: true,
      };
    }
    const original =
      !isMode && slot.variants.size === 1
        ? slot.variants.values().next().value
        : (slot.variants.get(provider) ?? slot.variants.get(undefined));
    const preset =
      isMode && original && account && slot.variants.get(provider) === original
        ? {
            ...original,
            modelSelection: { ...original.modelSelection, instanceId: account.instanceId },
          }
        : original;
    const selection = preset && selectionForPicker(preset);
    return {
      slot,
      preset: selection,
      state: selection ? resolve(selection) : null,
      recommended: false,
    };
  });
  const showRow = (row: (typeof rows)[number]) => {
    if (edit !== null) return true;
    if (recommended) return row.recommended;
    const { variants, name } = row.slot;
    return modelPresetMode(name) !== null || variants.has(provider) || variants.has(undefined);
  };
  const labels = modelJumpLabelsByKey(
    ordered.map((slot) => slot.id),
    keybindings,
    props.terminalOpen,
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- gives the open preset menu ownership of model-picker shortcuts
  useLayoutEffect(() => registerModelPickerContent(), []);

  const apply = (row: (typeof rows)[number] | undefined) => {
    if (edit || !row?.preset || !showRow(row) || row.state?.kind !== "ready") return;
    if (row.usePresetSpeed) props.onApply(row.preset, true);
    else props.onApply(row.preset);
    announce(gt`Preset: ${{ name: row.preset.name }}`, "model-picker");
  };
  const saveOrder = async () => {
    if (!edit?.moves.length) {
      setEdit(null);
      return;
    }
    setSaving(true);
    const result = await updatePresets((latest) =>
      applyMoves(modelPresetSlots(latest, props.entries), edit.moves).flatMap((slot) => [
        ...slot.variants.values(),
      ]),
    );
    setSaving(false);
    if (result?._tag === "Success") setEdit(null);
  };

  return (
    <div
      className="flex max-h-(--available-height) w-68 max-w-[calc(100vw-2rem)] flex-col"
      data-model-picker-content="true"
      onKeyDown={(event) => {
        if (
          edit ||
          (event.target instanceof Element && event.target.closest("[role=combobox]")) ||
          event.altKey ||
          event.ctrlKey ||
          event.metaKey ||
          event.shiftKey
        )
          return;
        if (
          (event.key === "ArrowLeft" || event.key === "ArrowRight") &&
          canCycleAccounts &&
          event.target instanceof Element &&
          event.target.closest("[data-quick-preset]")
        ) {
          event.preventDefault();
          cycleAccount(event.key === "ArrowLeft" ? -1 : 1);
          return;
        }
        if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
        // Up and down walk the presets and then the menu rows below them, so All models is
        // reachable without the mouse; Right on it opens the model columns.
        const buttons = Array.from(
          event.currentTarget.querySelectorAll<HTMLElement>(
            "[data-quick-preset]:not(:disabled), [data-quick-menu-item]",
          ),
        ).filter((button) => button.getClientRects().length > 0);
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
            isCommandPaletteOpen() ||
            (event.target instanceof Element && event.target.closest('[data-slot="select-popup"]'))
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
            if (canCycleAccounts) cycleAccount(command === "modelPicker.previousProvider" ? -1 : 1);
            else props.onAdvanced();
            return;
          }
          const slot = modelPickerJumpIndexFromCommand(command ?? "");
          if (slot === null) return;
          event.preventDefault();
          event.stopPropagation();
          apply(rows[slot]);
        }}
      />
      <div className="flex min-h-8 shrink-0 items-center justify-between gap-1.5 px-2 py-1.5">
        {edit ? (
          <PopoverTitle>
            <T>My presets</T>
          </PopoverTitle>
        ) : hasModes || menuAccounts.length > 1 ? (
          <div className="min-w-0 flex-1">
            <Select
              value={recommended ? RECOMMENDED : account?.instanceId}
              onValueChange={(value) => {
                if (value) chooseAccount(value);
              }}
            >
              <SelectTrigger size="compact" aria-label={gt`Preset account`}>
                <SelectValue>
                  {recommended ? gt`Recommended` : account ? accountMenuLabel(account) : ""}
                </SelectValue>
              </SelectTrigger>
              <SelectPopup alignItemWithTrigger={false} {...composerFloatingLayerProps}>
                {hasModes ? (
                  <SelectItem value={RECOMMENDED}>
                    <T>Recommended</T>
                  </SelectItem>
                ) : null}
                {menuAccounts.map((entry) => (
                  <SelectItem key={entry.instanceId} value={entry.instanceId}>
                    {accountMenuLabel(entry)}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </div>
        ) : (
          <PopoverTitle>
            <T>My presets</T>
          </PopoverTitle>
        )}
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
        ) : ordered.length > 1 ? (
          <Button
            size="xs"
            variant="ghost"
            onClick={() => setEdit({ base: props.presets, moves: [] })}
          >
            <T>Reorder</T>
          </Button>
        ) : null}
      </div>
      <div className="flex min-h-0 min-w-0 flex-col gap-0.5 overflow-y-auto overscroll-contain px-1 pb-1">
        {rows.map((row, index) => {
          if (!showRow(row)) return null;
          const { slot, preset, state } = row;
          const selected =
            preset !== undefined &&
            (row.usePresetSpeed
              ? !!props.currentSelection &&
                modelSelectionsEqual(preset.modelSelection, props.currentSelection)
              : preset.id === props.selectedPresetId &&
                preset.modelSelection.instanceId === props.activeInstanceId);
          // The menu or the account icon already names the account; repeat it only for a preset
          // saved on a different account than the one the menu shows.
          const accountPrefix = state?.kind === "ready" ? `${state.entry.displayName} · ` : "";
          const detail =
            state?.kind === "ready"
              ? (row.recommended || state.entry.instanceId === account?.instanceId) &&
                state.summary.startsWith(accountPrefix)
                ? state.summary.slice(accountPrefix.length)
                : state.summary
              : (state?.reason ??
                (row.recommended
                  ? gt`No verified weekly spare`
                  : gt`No preset saved for ${{ provider: providerLabel }}`));
          const recommendedEntry = row.recommended && state?.kind === "ready" ? state.entry : null;
          const jumpLabel = labels.get(slot.id);
          const contents = (
            <>
              <span className="flex w-4 shrink-0 justify-center">
                {selected ? <CheckIcon aria-hidden="true" className="size-3.5" /> : null}
              </span>
              <span className="flex min-w-0 flex-1 items-baseline gap-2 text-start">
                <span className="flex shrink-0 items-center gap-1.5 self-center text-sm leading-snug font-medium">
                  {recommendedEntry ? (
                    <SharedTooltipTrigger
                      render={<span className="flex shrink-0" data-recommended-account-icon />}
                      label={recommendedEntry.displayName}
                    >
                      <ProviderInstanceIcon
                        driverKind={recommendedEntry.driverKind}
                        displayName={recommendedEntry.displayName}
                        accentColor={recommendedEntry.accentColor}
                        showBadge={shouldShowInstanceBadge(recommendedEntry, props.entries)}
                        badgeText={providerInstancePickerBadge(recommendedEntry, props.entries)}
                        className="size-4"
                        iconClassName="size-4"
                        indicatorBackground="var(--popover)"
                        badgeClassName="right-[-0.125rem] bottom-[-0.125rem] h-3 min-w-3 px-0.5 text-5xs"
                      />
                    </SharedTooltipTrigger>
                  ) : null}
                  <span className="whitespace-nowrap">{slot.name}</span>
                  {recommendedEntry ? (
                    <span className="sr-only">{recommendedEntry.displayName}</span>
                  ) : null}
                </span>
                <span className="min-w-0 flex-1 truncate text-end text-xs leading-snug text-muted-foreground">
                  {detail}
                </span>
              </span>
              {jumpLabel ? <Kbd>{jumpLabel}</Kbd> : null}
            </>
          );
          return edit ? (
            <div key={slot.id} className="flex min-h-8 shrink-0 items-center gap-2 px-2">
              {contents}
              <div className="flex shrink-0 gap-0.5">
                <Button
                  size="icon-xs"
                  variant="ghost-muted"
                  aria-label={gt`Move ${{ name: slot.name }} up`}
                  disabled={saving || index === 0}
                  onClick={() => move(slot.id, -1)}
                >
                  <ArrowUpIcon />
                </Button>
                <Button
                  size="icon-xs"
                  variant="ghost-muted"
                  aria-label={gt`Move ${{ name: slot.name }} down`}
                  disabled={saving || index === rows.length - 1}
                  onClick={() => move(slot.id, 1)}
                >
                  <ArrowDownIcon />
                </Button>
              </div>
            </div>
          ) : (
            <div key={slot.id}>
              <button
                type="button"
                aria-pressed={selected}
                disabled={state?.kind !== "ready"}
                data-quick-preset
                onClick={() => apply(row)}
                className={cn(
                  "flex min-h-8 w-full shrink-0 cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-popover-foreground outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60",
                  selected && "bg-accent",
                )}
              >
                {contents}
              </button>
              {row.recommended && preset && state?.kind === "ready" ? (
                <details name={capacityDisclosureGroup} className="mx-1 border-b border-border/50">
                  <summary
                    data-quick-menu-item
                    aria-label={gt`Capacity for ${{ preset: slot.name }}`}
                    className="min-h-6 cursor-pointer rounded-sm px-2 py-0.5 text-xs text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  >
                    {row.usePresetSpeed
                      ? gt`${{ account: state.entry.displayName }} · saved default`
                      : gt`${{ account: state.entry.displayName }} · ${{ pace: row.choices?.[0] ? capacityPaceLabel(row.choices[0].capacity, messages) : gt`Pace unverified` }}`}
                  </summary>
                  <div className="space-y-1 pb-1.5 text-xs">
                    {row.usePresetSpeed ? (
                      <p className="px-2 text-muted-foreground">{gt`Your saved default takes precedence. Capacity alternatives follow the weekly queue.`}</p>
                    ) : null}
                    {row.choices?.map(({ entry, route, capacity }) => {
                      const current = modelSelectionsEqual(
                        preset.modelSelection,
                        route.preset.modelSelection,
                      );
                      const budget = capacity.deadline
                        ? gt`${{ pace: capacityPaceLabel(capacity, messages) }} · ${{ deadline: capacityDeadlineLabel(capacity.deadline, locale, messages) }} ET`
                        : capacityPaceLabel(capacity, messages);
                      return (
                        <div
                          key={entry.instanceId}
                          className="space-y-0.5 rounded-md bg-muted/60 px-2 py-1"
                        >
                          {current ? (
                            <p className="font-medium">{route.state.summary}</p>
                          ) : (
                            <button
                              type="button"
                              data-quick-menu-item
                              className="min-h-6 w-full cursor-pointer rounded-sm text-start font-medium text-foreground underline decoration-border underline-offset-2 outline-none hover:decoration-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                              onClick={() => {
                                props.onApply(route.preset);
                                announce(
                                  gt`Preset: ${{ name: route.preset.name }}`,
                                  "model-picker",
                                );
                              }}
                            >
                              {route.state.summary}
                            </button>
                          )}
                          <p className="text-success-foreground">{budget}</p>
                          <p className="text-muted-foreground">
                            {capacityReason(capacity, messages)}
                          </p>
                        </div>
                      );
                    })}
                    {row.choices?.length === 0 ? (
                      <p className="px-2 text-muted-foreground">{gt`No verified weekly spare`}</p>
                    ) : null}
                  </div>
                </details>
              ) : null}
            </div>
          );
        })}
      </div>
      {!edit ? (
        <div className="mt-auto grid shrink-0 border-t border-border/70 p-1">
          <Link
            data-quick-menu-item
            to="/usage"
            search={{
              view: "limits",
              ...(props.environmentId ? { machine: props.environmentId } : {}),
            }}
            className="flex min-h-8 items-center justify-between rounded-md px-2 text-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          >
            <T>Manage presets</T>
            <ChevronRightIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
          </Link>
          <button
            type="button"
            data-model-cascade-trigger
            data-quick-menu-item
            aria-expanded={props.catalogOpen}
            onPointerEnter={(event) => {
              if (event.pointerType !== "mouse") return;
              // Hover intent: the row sits right above the trigger, so a pointer passing
              // through on its way to the presets must not throw the catalog open.
              window.clearTimeout(hoverTimer.current);
              hoverTimer.current = window.setTimeout(
                () => props.onShowAll("hover", scope),
                SHOW_ALL_HOVER_DELAY_MS,
              );
            }}
            onPointerLeave={() => window.clearTimeout(hoverTimer.current)}
            onClick={() => {
              window.clearTimeout(hoverTimer.current);
              props.onShowAll("activate", scope);
            }}
            onKeyDown={(event) => {
              if (event.key !== "ArrowRight" || event.altKey || event.ctrlKey || event.metaKey)
                return;
              event.preventDefault();
              props.onShowAll("activate", scope);
            }}
            className="flex min-h-8 cursor-pointer items-center justify-between rounded-md px-2 text-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring aria-expanded:bg-accent"
          >
            <T>All models…</T>
            <ChevronRightIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
          </button>
          {canCycleAccounts ? (
            <p className="flex items-center gap-1 px-2 pt-1 pb-0.5 text-muted-foreground text-xs">
              <Kbd>←</Kbd>
              <Kbd>→</Kbd>
              <T>switch account</T>
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** Accounts in provider order, alphabetical within a provider (Sonam's Codex before Yan's Codex). */
function orderedPresetAccounts(
  entries: readonly ProviderInstanceEntry[],
  providers: readonly string[],
): ProviderInstanceEntry[] {
  const rank = (driver: string) => {
    const index = providers.indexOf(driver);
    return index < 0 ? providers.length : index;
  };
  return entries
    .filter(({ driverKind }) => providers.includes(driverKind))
    .toSorted(
      (a, b) =>
        rank(a.driverKind) - rank(b.driverKind) || a.displayName.localeCompare(b.displayName),
    );
}
