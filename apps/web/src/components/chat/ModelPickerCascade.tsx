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
import { getDisplayModelName, type ModelEsque } from "./providerIconUtils";

const panelWidths = ["w-32", "w-40", "w-28", "w-28"];

export function focusCascadePanel(popup: HTMLElement | null, index: number) {
  requestAnimationFrame(() => {
    popup
      ?.querySelector<HTMLElement>(
        `[data-model-cascade-panel="${index}"] [data-cascade-row]:not(:disabled)`,
      )
      ?.focus({ preventScroll: true });
  });
}

type Choice = { value: string | boolean; label: string };
type Row = {
  key: string;
  label: string;
  next?: boolean;
  selected?: boolean;
  disabledReason?: string | null;
  preview?: () => void;
  choose: () => void;
};

export function ModelPickerCascade(props: {
  entries: ReadonlyArray<ProviderInstanceEntry>;
  models: ReadonlyMap<ProviderInstanceId, ReadonlyArray<ModelEsque>>;
  current: ModelSelection | null;
  stacked: boolean;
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
  const [accountId, setAccountId] = useState<ProviderInstanceId | null>(null);
  const [model, setModel] = useState<string | null>(null);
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
  const panels: Array<{ id: string; label: string; rows: Row[] }> = [
    {
      id: "account",
      label: gt("Account"),
      rows: props.entries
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
      label: gt("Model"),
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
            label: getDisplayModelName(item),
            disabledReason,
            next,
            selected: current?.instanceId === accountId && current.model === item.slug,
            preview: () => {
              setModel(next ? item.slug : null);
              setEffort(null);
            },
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
          label: gt("Reasoning"),
          rows: reasoningChoices.map((choice) => ({
            key: String(choice.value),
            label: choice.label,
            next: speedChoices.length > 0,
            selected: getProviderOptionCurrentValue(info.reasoning, selection) === choice.value,
            choose: () => (speedChoices.length ? setEffort(choice) : apply(account, model, choice)),
          })),
        });
      }
      if (speedChoices.length && (effort || reasoningChoices.length === 0)) {
        panels.push({
          id: "speed",
          label: gt("Speed"),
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
    if (index === 0) {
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

  return panels.map(({ id, label, rows }, index) =>
    props.stacked && index !== panels.length - 1 ? null : (
      <section
        key={id}
        aria-label={label}
        data-model-cascade-panel={index}
        data-model-picker-content="true"
        className={cn(
          "flex max-h-(--available-height) min-h-0 shrink-0 flex-col self-end border-s border-border/70 p-1 text-sm",
          props.stacked
            ? "w-80 max-w-[calc(100vw-2rem)] border-s-0"
            : ["dropdown-glass rounded-lg shadow-sm", panelWidths[index]],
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
        <header className="flex items-center gap-1 px-1.5 py-1 text-xs font-medium text-muted-foreground">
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
              <span className="min-w-0 wrap-anywhere">{row.label}</span>
              {row.next ? (
                <ChevronRightIcon aria-hidden="true" className="size-3 shrink-0" />
              ) : null}
            </button>
          ))}
        </div>
        {index === 0 ? (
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
    ),
  );
}
