import type {
  ModelSelection,
  ProviderInstanceId,
  ProviderOptionDescriptor,
} from "@t3tools/contracts";
import {
  isReasoningControl,
  selectableProviderOptionChoices,
} from "@t3tools/client-runtime/model-traits";
import { getProviderOptionCurrentValue, getProviderOptionDescriptors } from "@t3tools/shared/model";
import { T, useGT } from "gt-react";
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import { useLayoutEffect, useState } from "react";
import { cn } from "~/lib/utils";
import { registerModelPickerContent } from "../../modelPickerVisibility";
import type { ProviderInstanceEntry } from "../../providerInstances";
import { getTriggerDisplayModelName, type ModelEsque } from "./providerIconUtils";

const columnIds = ["account", "model", "reasoning", "speed"] as const;

export function focusCascadePanel(popup: HTMLElement | null, index: number) {
  requestAnimationFrame(() => {
    const panel = popup?.querySelector(`[data-model-cascade-panel="${index}"]`);
    const row =
      panel?.querySelector<HTMLElement>(
        '[data-cascade-row][aria-expanded="true"]:not(:disabled)',
      ) ?? panel?.querySelector<HTMLElement>("[data-cascade-row]:not(:disabled)");
    row?.focus({ preventScroll: true });
  });
}

type Choice = { value: string | boolean; label: string };
type Row = {
  key: string;
  label: string;
  next?: boolean;
  selected?: boolean;
  disabledReason?: string | null;
  choose: () => void;
};

export function ModelPickerCascade(props: {
  entries: ReadonlyArray<ProviderInstanceEntry>;
  models: ReadonlyMap<ProviderInstanceId, ReadonlyArray<ModelEsque>>;
  current: ModelSelection | null;
  stacked: boolean;
  /** Account already chosen in the preset menu: start at Model and leave out the Account column. */
  scope?: ProviderInstanceId | null | undefined;
  getDisabledReason: (id: ProviderInstanceId, model: string) => string | null;
  onApply: (selection: ModelSelection) => void;
  onBack: () => void;
  onAdvanced: () => void;
}) {
  const gt = useGT();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the stacked catalog replaces the preset panel's shortcut registration
  useLayoutEffect(
    () => (props.stacked ? registerModelPickerContent() : undefined),
    [props.stacked],
  );
  const scope = props.entries.some(({ instanceId }) => instanceId === props.scope)
    ? (props.scope ?? null)
    : null;
  const [accountId, setAccountId] = useState<ProviderInstanceId | null>(scope);
  // Columns open on the current model (or the account's first) so Reasoning and Speed show real
  // choices instead of empty headers until the pointer reaches a model.
  const [model, setModel] = useState<string | null>(() => {
    if (!scope || props.stacked) return null;
    if (props.current?.instanceId === scope) return props.current.model;
    const usable = (props.models.get(scope) ?? []).find(
      ({ slug, isLegacy, isUnavailable }) =>
        !isLegacy && !isUnavailable && !props.getDisabledReason(scope, slug),
    );
    return usable?.slug ?? null;
  });
  const [effort, setEffort] = useState<Choice | null>(null);
  const account = props.entries.find((entry) => entry.instanceId === accountId);
  const models = account ? (props.models.get(account.instanceId) ?? []) : [];
  const current = props.current;
  const supports = (entry: ProviderInstanceEntry, slug: string) =>
    props.getDisabledReason(entry.instanceId, slug);
  const choices = (descriptor: ProviderOptionDescriptor | undefined): ReadonlyArray<Choice> => {
    if (descriptor?.type === "select") {
      return selectableProviderOptionChoices(descriptor).map(({ id, label }) => ({
        value: id,
        label,
      }));
    }
    if (descriptor?.type === "boolean") {
      return [
        { value: false, label: descriptor.id === "fastMode" ? gt("Standard") : gt("Off") },
        { value: true, label: descriptor.id === "fastMode" ? gt("Fast") : gt("On") },
      ];
    }
    return [];
  };
  const details = (entry: ProviderInstanceEntry, slug: string) => {
    const sameModel = current?.instanceId === entry.instanceId && current.model === slug;
    const caps = entry.models.find((candidate) => candidate.slug === slug)?.capabilities;
    const descriptors = caps ? getProviderOptionDescriptors({ caps }) : [];
    return {
      options: sameModel ? (current.options ?? []) : [],
      reasoning: descriptors.find(isReasoningControl),
      speed: descriptors.find(({ id }) => id === "fastMode" || id === "serviceTier"),
    };
  };
  const apply = (
    entry: ProviderInstanceEntry,
    slug: string,
    reasoning?: Choice,
    speed?: Choice,
  ) => {
    const info = details(entry, slug);
    const options = info.options.filter(
      ({ id }) => (!reasoning || id !== info.reasoning?.id) && (!speed || id !== info.speed?.id),
    );
    if (info.reasoning && reasoning)
      options.push({ id: info.reasoning.id, value: reasoning.value });
    if (info.speed && speed) options.push({ id: info.speed.id, value: speed.value });
    props.onApply({ instanceId: entry.instanceId, model: slug, options });
  };
  const labels = {
    account: gt("Account"),
    model: gt("Model"),
    reasoning: gt("Reasoning"),
    speed: gt("Speed"),
  };
  const panels: Array<{ id: (typeof columnIds)[number]; rows: Row[] }> = [
    {
      id: "account",
      rows: accountsInMenuOrder(props.entries)
        .filter((entry) => entry.enabled && props.models.get(entry.instanceId)?.length)
        .map((entry) => ({
          key: entry.instanceId,
          label: entry.displayName,
          next: true,
          selected: current?.instanceId === entry.instanceId,
          choose: () => {
            if (entry.instanceId === accountId) return;
            setAccountId(entry.instanceId);
            setModel(null);
            setEffort(null);
          },
        })),
    },
  ];
  if (account) {
    panels.push({
      id: "model",
      rows: models
        .filter(
          ({ isLegacy, slug }) =>
            !isLegacy || (current?.instanceId === accountId && current.model === slug),
        )
        .map((item) => {
          const info = details(account, item.slug);
          const disabledReason =
            supports(account, item.slug) ?? (item.isUnavailable ? gt("Unavailable") : null);
          const next = choices(info.reasoning).length > 0 || choices(info.speed).length > 0;
          return {
            key: item.slug,
            // The account already names the provider, so "Opus 5.5" rather than "Claude Opus 5.5".
            label: getTriggerDisplayModelName(item, account.driverKind),
            disabledReason,
            next,
            selected: current?.instanceId === accountId && current.model === item.slug,
            choose: () => {
              if (next) {
                if (item.slug === model) return;
                setModel(item.slug);
                setEffort(null);
              } else {
                apply(account, item.slug);
              }
            },
          };
        }),
    });
    if (model) {
      const info = details(account, model);
      const reasoningChoices = choices(info.reasoning);
      const speedChoices = choices(info.speed);
      const selection = { instanceId: account.instanceId, model, options: info.options };
      if (reasoningChoices.length) {
        panels.push({
          id: "reasoning",
          rows: reasoningChoices.map((choice) => ({
            key: String(choice.value),
            label: choice.label,
            next: speedChoices.length > 0,
            selected: getProviderOptionCurrentValue(info.reasoning, selection) === choice.value,
            choose: () => (speedChoices.length ? setEffort(choice) : apply(account, model, choice)),
          })),
        });
      }
      // Speed shows with the model; until a reasoning row is picked it applies the current one.
      if (speedChoices.length && (!props.stacked || effort || reasoningChoices.length === 0)) {
        panels.push({
          id: "speed",
          rows: speedChoices.map((choice) => ({
            key: String(choice.value),
            label: choice.label,
            selected: getProviderOptionCurrentValue(info.speed, selection) === choice.value,
            choose: () => apply(account, model, effort ?? undefined, choice),
          })),
        });
      }
    }
  }
  const parkFocus = (element: HTMLElement) => {
    element.closest<HTMLElement>('[data-slot="popover-popup"]')?.focus({ preventScroll: true });
  };
  const back = (index: number, element: HTMLElement) => {
    if (props.stacked) parkFocus(element);
    if (index === 0 || (scope && index === 1)) {
      props.onBack();
      return;
    }
    if (props.stacked) {
      if (index === 1) setAccountId(null);
      else if (index === 3 || effort) setEffort(null);
      else setModel(null);
    }
    focusCascadePanel(element.closest('[data-slot="popover-popup"]'), index - 1);
  };

  // Columns appear only when they can hold something: no Account column once the preset menu
  // names the account, and no Speed column for an account whose models have no speed choice.
  const accountHasSpeed =
    account !== undefined &&
    models.some(({ slug }) => choices(details(account, slug).speed).length > 0);
  // Each column is as wide as the longest label it can show for this account, so it fits its
  // content and still does not shift while the pointer moves between models.
  const accountModels = account ? models.map(({ slug }) => details(account, slug)) : [];
  const sizer: Record<(typeof columnIds)[number], string[]> = {
    account: panels[0]?.rows.map(({ label }) => label) ?? [],
    model: panels.find(({ id }) => id === "model")?.rows.map(({ label }) => label) ?? [],
    reasoning: accountModels.flatMap(({ reasoning }) =>
      choices(reasoning).map(({ label }) => label),
    ),
    speed: accountModels.flatMap(({ speed }) => choices(speed).map(({ label }) => label)),
  };
  const visibleIds = props.stacked
    ? panels.slice(-1).map(({ id }) => id)
    : columnIds.filter(
        (id) => !(id === "account" && scope) && !(id === "speed" && !accountHasSpeed),
      );
  return visibleIds.map((id) => {
    const index = panels.findIndex((panel) => panel.id === id);
    const label = labels[id];
    const rows = panels[index]?.rows ?? [];
    return (
      <section
        key={id}
        aria-label={label}
        data-model-cascade-panel={index >= 0 ? index : undefined}
        data-model-picker-content="true"
        className={cn(
          "flex max-h-(--available-height) min-h-0 shrink-0 flex-col p-1 text-sm",
          props.stacked
            ? "w-80 max-w-[calc(100vw-2rem)]"
            : "w-max max-w-52 min-w-24 border-s border-border/70",
          index < 0 && "bg-foreground/3",
        )}
        onKeyDown={(event) => {
          if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
          if (event.key === "ArrowLeft") {
            event.preventDefault();
            back(index, event.currentTarget);
          }
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            const buttons = Array.from(
              event.currentTarget.querySelectorAll<HTMLButtonElement>(
                "[data-cascade-row]:not(:disabled)",
              ),
            );
            if (!buttons.length) return;
            const currentIndex = buttons.indexOf(event.target as HTMLButtonElement);
            const direction = event.key === "ArrowDown" ? 1 : -1;
            buttons[(currentIndex + direction + buttons.length) % buttons.length]?.focus();
            event.preventDefault();
          }
        }}
      >
        <header className="flex min-h-7 shrink-0 items-center gap-1 px-1.5 text-xs font-medium text-muted-foreground">
          {props.stacked ? (
            <button
              type="button"
              className="rounded p-1 hover:bg-accent"
              onClick={(event) => back(index, event.currentTarget)}
              aria-label={gt("Back")}
            >
              <ChevronLeftIcon className="size-3" />
            </button>
          ) : null}
          {label}
        </header>
        {props.stacked ? null : (
          <div aria-hidden="true" className="invisible h-0 overflow-hidden whitespace-nowrap">
            {[...new Set(sizer[id])].map((text) => (
              <div key={text} className="flex gap-0.5 px-1.5">
                {text}
                <span className="w-3" />
              </div>
            ))}
          </div>
        )}
        <div className="min-h-0 overflow-y-auto overscroll-contain">
          {rows.map((row) => (
            <button
              key={row.key}
              type="button"
              data-cascade-row
              aria-current={row.selected || undefined}
              aria-expanded={
                row.next
                  ? index === 0
                    ? row.key === accountId
                    : index === 1
                      ? row.key === model
                      : row.key === String(effort?.value)
                  : undefined
              }
              disabled={Boolean(row.disabledReason)}
              aria-label={row.disabledReason ? `${row.label} · ${row.disabledReason}` : undefined}
              className="flex min-h-7 w-full items-center justify-between gap-0.5 rounded px-1.5 text-start hover:bg-accent focus-visible:bg-accent aria-current:font-semibold aria-expanded:bg-accent disabled:opacity-50"
              onPointerEnter={(event) => {
                if (
                  !props.stacked &&
                  row.next &&
                  !row.disabledReason &&
                  event.pointerType === "mouse"
                )
                  row.choose();
              }}
              onClick={(event) => {
                if (props.stacked && row.next) parkFocus(event.currentTarget);
                row.choose();
                if (row.next)
                  focusCascadePanel(
                    event.currentTarget.closest('[data-slot="popover-popup"]'),
                    index + 1,
                  );
              }}
              onKeyDown={(event) => {
                if (
                  event.key !== "ArrowRight" ||
                  !row.next ||
                  event.altKey ||
                  event.ctrlKey ||
                  event.metaKey ||
                  event.shiftKey
                )
                  return;
                event.preventDefault();
                if (props.stacked) parkFocus(event.currentTarget);
                row.choose();
                focusCascadePanel(
                  event.currentTarget.closest('[data-slot="popover-popup"]'),
                  index + 1,
                );
              }}
            >
              <span
                className={cn("min-w-0", props.stacked ? "wrap-anywhere" : "whitespace-nowrap")}
              >
                {row.label}
              </span>
              {row.next ? (
                <ChevronRightIcon aria-hidden="true" className="size-3 shrink-0" />
              ) : null}
            </button>
          ))}
        </div>
        {index === (scope ? 1 : 0) ? (
          <button
            type="button"
            data-cascade-row
            className="min-h-7 rounded px-1.5 text-start text-xs hover:bg-accent"
            onClick={props.onAdvanced}
          >
            <T>Search models...</T>
          </button>
        ) : null}
      </section>
    );
  });
}

/** Same order as the preset menu: providers as listed, accounts alphabetical within each. */
function accountsInMenuOrder(
  entries: ReadonlyArray<ProviderInstanceEntry>,
): ProviderInstanceEntry[] {
  const drivers = [...new Set(entries.map(({ driverKind }) => driverKind))];
  return entries.toSorted(
    (a, b) =>
      drivers.indexOf(a.driverKind) - drivers.indexOf(b.driverKind) ||
      a.displayName.localeCompare(b.displayName),
  );
}
