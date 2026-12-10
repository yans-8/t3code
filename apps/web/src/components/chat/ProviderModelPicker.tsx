import { providerInstancePickerBadge } from "@t3tools/client-runtime/state/provider-instance-display";
import {
  ANTIGRAVITY_DEFAULT_MODEL,
  type ModelPreset,
  type ModelSelection,
  type ProviderInstanceId,
  type EnvironmentId,
  type ProviderDriverKind,
  type ResolvedKeybindingsConfig,
} from "@t3tools/contracts";
import { modelSelectionsEqual } from "@t3tools/shared/model";
import { ChevronDownIcon } from "lucide-react";
import { RegistryContext } from "@effect/atom-react";
import { T, useGT, plural, part } from "gt-react";
import {
  createContext,
  memo,
  type ReactNode,
  useContext,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { cn } from "~/lib/utils";
import { useEnvironmentModelPresets } from "../../hooks/useSettings";
import { withoutComposerSpeed } from "../../modelPresets";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import { ModelPickerContent, resolveModelPickerSelectedModel } from "./ModelPickerContent";
import { QuickPresetPicker } from "./QuickPresetPicker";
import { focusCascadePanel, ModelPickerCascade } from "./ModelPickerCascade";
import { retainedModelWhileProviderLocked } from "./ProviderModelPicker.logic";
import { ChatGptSharingControl } from "./ChatGptSharingControl";
import { ProviderInstanceIcon } from "./ProviderInstanceIcon";
import { ModelEsque, getDisplayModelName, getTriggerDisplayModelName } from "./providerIconUtils";
import { shouldShowInstanceBadge, type ProviderInstanceEntry } from "../../providerInstances";
import { ComposerControl, type ComposerControlSize } from "./ComposerControl";
import { takeOpenTarget, useComposerMenuProps } from "./composerEventScope";
import { shortcutLabelForCommand } from "../../keybindings";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

/** Holds the page still behind the open picker; its lifetime is the popup element's. */
function lockBackgroundScroll(popup: HTMLElement | null) {
  if (!popup) return;
  const { documentElement, body } = document;
  const previousDocumentOverscrollBehavior = documentElement.style.overscrollBehavior;
  const previousBodyOverflow = body.style.overflow;
  const previousBodyPaddingRight = body.style.paddingRight;
  const scrollbarWidth = window.innerWidth - documentElement.clientWidth;

  documentElement.style.overscrollBehavior = "contain";
  body.style.overflow = "hidden";
  if (scrollbarWidth > 0) {
    body.style.paddingRight = `${scrollbarWidth}px`;
  }

  const shouldAllowOverlayScroll = (target: EventTarget | null) => {
    return (
      target instanceof Element &&
      target.closest(
        "[data-model-picker-content], [data-model-picker-effort], [data-model-picker-option-menu]",
      )
    );
  };
  const preventBackgroundWheel = (event: WheelEvent) => {
    if (shouldAllowOverlayScroll(event.target)) {
      return;
    }
    event.preventDefault();
  };
  const preventBackgroundTouchMove = (event: TouchEvent) => {
    if (shouldAllowOverlayScroll(event.target)) {
      return;
    }
    event.preventDefault();
  };

  document.addEventListener("wheel", preventBackgroundWheel, { capture: true, passive: false });
  document.addEventListener("touchmove", preventBackgroundTouchMove, {
    capture: true,
    passive: false,
  });

  return () => {
    document.removeEventListener("wheel", preventBackgroundWheel, { capture: true });
    document.removeEventListener("touchmove", preventBackgroundTouchMove, { capture: true });
    documentElement.style.overscrollBehavior = previousDocumentOverscrollBehavior;
    body.style.overflow = previousBodyOverflow;
    body.style.paddingRight = previousBodyPaddingRight;
  };
}

/** What a docked effort column needs from its picker: the model it serves. */
export const DockedPickerContext = createContext<{ modelLabel: string }>({ modelLabel: "" });

export const ProviderModelPicker = memo(function ProviderModelPicker(props: {
  environmentId: EnvironmentId | null;
  workspaceCwd?: string | null;
  activeInstanceId: ProviderInstanceId;
  model: string;
  selectedModels?: ReadonlyArray<{ instanceId: ProviderInstanceId; model: string }>;
  onToggleModel?: (instanceId: ProviderInstanceId, model: string) => void;
  lockedProvider: ProviderDriverKind | null;
  lockedContinuationGroupKey?: string | null;
  instanceEntries: ReadonlyArray<ProviderInstanceEntry>;
  keybindings?: ResolvedKeybindingsConfig;
  modelOptionsByInstance: ReadonlyMap<ProviderInstanceId, ReadonlyArray<ModelEsque>>;
  activeProviderIconClassName?: string;
  instanceIndicatorBackground?: string;
  size?: ComposerControlSize;
  compact?: boolean;
  isComposerOwned?: boolean;
  disabled?: boolean;
  terminalOpen?: boolean;
  open?: boolean;
  popupAlign?: "start" | "end";
  triggerClassName?: string;
  triggerLabel?: string;
  triggerAriaLabel?: string;
  showTriggerChevron?: boolean;
  onOpenChange?: (open: boolean) => void;
  onOpenProviderSetup?: (instanceId: ProviderInstanceId) => void;
  /** Shows a + under the provider rail; the picker closes before this runs. */
  onAddProvider?: () => void;
  getModelDisabledReason?: (instanceId: ProviderInstanceId, model: string) => string | null;
  onInstanceModelChange: (instanceId: ProviderInstanceId, model: string) => void;
  onCombinationSelect?: (selection: ModelSelection) => void;
  /** Shown after the model name inside the same trigger, such as the effort level. */
  triggerSuffix?: ReactNode;
  /** Names the suffix for the tooltip and screen readers. */
  triggerDetail?: string | null;
  /** Composer shortcuts this trigger answers besides the picker's own. */
  triggerShortcuts?: string;
  /**
   * Docks an effort column beside the list and a footer under both. The popup then stays open
   * until Escape or an outside press, and picking a model moves focus to its levels.
   */
  effortColumn?: ReactNode;
  footer?: ReactNode;
  automatic?: { readonly selected: boolean; readonly onSelect: () => void };
  /** Named presets in Favorites; applying one sets the whole selection and closes the picker. */
  quickPresets?: boolean;
  presetDefaultSelection?: ModelSelection | null | undefined;
  modelPresets?: {
    current: ModelSelection | null;
    preservePresetSpeed?: boolean;
    onApply: (preset: ModelPreset, usePresetSpeed?: true) => void;
    instanceId?: ProviderInstanceId;
  };
}) {
  const composerFloatingLayerProps = useComposerMenuProps({ preserveDraftCaret: true });
  const [uncontrolledIsMenuOpen, setUncontrolledIsMenuOpen] = useState(false);
  const isMenuOpen = props.open ?? uncontrolledIsMenuOpen;
  const [catalogMode, setCatalogMode] = useState<"columns" | "steps" | "advanced" | null>(null);
  const [cascadeScope, setCascadeScope] = useState<ProviderInstanceId | null>(null);
  const [pickedPresetId, setPickedPresetId] = useState<string | null>(null);
  const [previousPreset, setPreviousPreset] = useState<{
    id: string;
    selection: ModelSelection;
  } | null>(null);
  const presets = useEnvironmentModelPresets(props.quickPresets ? props.environmentId : null);
  const hasQuickPresets = Boolean(props.quickPresets && props.modelPresets && presets.length > 0);
  const showQuickPresets = hasQuickPresets && catalogMode !== "advanced";
  const catalogRequested = !hasQuickPresets || catalogMode !== null;
  const currentPresetSelection = props.modelPresets?.current;
  const matchingPresets =
    hasQuickPresets && currentPresetSelection
      ? presets.filter(({ modelSelection }) =>
          modelSelectionsEqual(currentPresetSelection, modelSelection),
        )
      : [];
  const currentDriver = props.instanceEntries.find(
    (entry) => entry.instanceId === currentPresetSelection?.instanceId,
  )?.driverKind;
  const sameProviderPreset = (modelSelection: ModelSelection, ignoreSpeed = false) =>
    currentPresetSelection !== null &&
    currentPresetSelection !== undefined &&
    currentDriver !== undefined &&
    props.instanceEntries.some(
      ({ instanceId, driverKind }) =>
        instanceId === modelSelection.instanceId && driverKind === currentDriver,
    ) &&
    modelSelectionsEqual(
      ignoreSpeed ? withoutComposerSpeed(currentPresetSelection) : currentPresetSelection,
      {
        ...(ignoreSpeed ? withoutComposerSpeed(modelSelection) : modelSelection),
        instanceId: currentPresetSelection.instanceId,
      },
    );
  const presetIdentity = currentPresetSelection && withoutComposerSpeed(currentPresetSelection);
  const matchesPreviousIdentity =
    previousPreset !== null &&
    Boolean(presetIdentity && modelSelectionsEqual(previousPreset.selection, presetIdentity));
  const currentPreset = hasQuickPresets
    ? (presets.find(
        ({ id, modelSelection }) =>
          id === pickedPresetId && sameProviderPreset(modelSelection, true),
      ) ??
      presets.find(
        ({ id, modelSelection }) =>
          matchesPreviousIdentity &&
          id === previousPreset?.id &&
          sameProviderPreset(modelSelection, true),
      ) ??
      matchingPresets[0] ??
      presets.find(({ modelSelection }) => sameProviderPreset(modelSelection)) ??
      presets.find(({ modelSelection }) => sameProviderPreset(modelSelection, true)))
    : undefined;
  // Speed has its own control. Keep the displayed preset across a speed-only edit.
  if (currentPreset && presetIdentity) {
    if (currentPreset.id !== previousPreset?.id || !matchesPreviousIdentity) {
      setPreviousPreset({ id: currentPreset.id, selection: presetIdentity });
    }
  } else if (previousPreset) {
    setPreviousPreset(null);
  }
  const registry = useContext(RegistryContext);
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });
  const refreshModelCatalog = useEffectEvent(() => {
    const environmentId = props.environmentId;
    if (environmentId === null) return;
    // An older server drops the field and probes every provider.
    const config = registry.get(serverEnvironment.configValueAtom(environmentId));
    if (config?.environment.capabilities.modelCatalogRefresh !== true) return;
    void refreshProviders({ environmentId, input: { modelCatalogOnly: true } });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the server for newly released models on every open; a parent, a keybinding or the palette can open the picker, so no one handler sees them all
  useEffect(() => {
    if (isMenuOpen && catalogRequested) refreshModelCatalog();
  }, [isMenuOpen, catalogRequested]);
  const gt = useGT();
  const searchInputRef = useRef<HTMLInputElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const initialTarget = useRef<ReturnType<typeof takeOpenTarget>>(null);
  const popupRef = useRef<HTMLDivElement | null>(null);
  // Touch opens on the popup itself so the on-screen keyboard stays down until the search is tapped.
  const isCoarsePointer = useMediaQuery({ pointer: "coarse" });
  const size = props.size ?? "sm";
  const docked = props.effortColumn !== undefined;

  const activeEntry =
    props.instanceEntries.find((entry) => entry.instanceId === props.activeInstanceId) ?? null;

  const activeInstanceId = props.activeInstanceId;
  const selectedInstanceOptions = props.modelOptionsByInstance.get(activeInstanceId) ?? [];
  const selectedModel =
    resolveModelPickerSelectedModel({
      driverKind: activeEntry?.driverKind,
      model: props.model,
      options: selectedInstanceOptions,
    }) ??
    retainedModelWhileProviderLocked(activeEntry, props.model) ??
    (activeEntry?.driverKind === "opencode" || activeEntry?.driverKind === "antigravity"
      ? undefined
      : selectedInstanceOptions[0]);
  const triggerTitle = selectedModel
    ? getTriggerDisplayModelName(selectedModel, activeEntry?.driverKind)
    : props.model === ANTIGRAVITY_DEFAULT_MODEL
      ? gt`Choose model`
      : props.model || gt`Choose model`;
  const withUnavailable = (model: string, isUnavailable: boolean | undefined) =>
    isUnavailable ? gt`${{ model }} (Unavailable)` : model;
  const triggerLabel = selectedModel
    ? withUnavailable(getDisplayModelName(selectedModel), selectedModel.isUnavailable)
    : triggerTitle;
  const showInstanceBadge =
    activeEntry !== null && shouldShowInstanceBadge(activeEntry, props.instanceEntries);

  const setIsMenuOpen = (open: boolean) => {
    if (!open) setCatalogMode(null);
    props.onOpenChange?.(open);
    if (props.open === undefined) {
      setUncontrolledIsMenuOpen(open);
    }
  };

  /**
   * Focuses the selected reasoning level, else the first level. With `rows: "any"` it falls back
   * to the column's first enabled option. False when nothing took focus.
   */
  const focusEffort = (rows: "levels" | "any") => {
    const column = popupRef.current?.querySelector("[data-model-picker-effort]");
    const level =
      column?.querySelector<HTMLElement>(
        '[data-effort-level][aria-checked="true"]:not(:disabled)',
      ) ?? column?.querySelector<HTMLElement>("[data-effort-level]:not(:disabled)");
    // No aria-checked here: an On switch is checked but is not where focus belongs.
    const row =
      level ??
      (rows === "any"
        ? column?.querySelector<HTMLElement>("[data-effort-row]:not(:disabled)")
        : null);
    row?.focus({ preventScroll: true });
    row?.scrollIntoView({ block: "nearest" });
    return row != null;
  };
  const openTarget = (target: "effort" | "permissions") => {
    if (target === "effort") {
      focusEffort("any");
      return;
    }
    popupRef.current
      ?.querySelector<HTMLButtonElement>("[data-composer-permissions-trigger]")
      ?.click();
  };

  const openAdvanced = () => {
    popupRef.current?.focus({ preventScroll: true });
    setCatalogMode("advanced");
    if (!isCoarsePointer) {
      requestAnimationFrame(() => searchInputRef.current?.focus({ preventScroll: true }));
    }
  };
  const openCascade = (source: "hover" | "activate", scope: ProviderInstanceId | null) => {
    setCascadeScope(scope);
    // With the account named in the preset menu, the first column is Model (panel 1).
    const firstPanel = scope ? 1 : 0;
    if (catalogMode === "columns") {
      if (source === "activate") focusCascadePanel(popupRef.current, firstPanel);
      return;
    }
    const rightSpace = window.innerWidth - (popupRef.current?.getBoundingClientRect().left ?? 0);
    const stacked = isCoarsePointer || rightSpace < 720;
    if (stacked && source === "hover") return;
    if (stacked) popupRef.current?.focus({ preventScroll: true });
    setCatalogMode(stacked ? "steps" : "columns");
    if (source === "activate") focusCascadePanel(popupRef.current, firstPanel);
  };
  const applyPreset = (preset: ModelPreset, usePresetSpeed?: true) => {
    if (props.disabled) return;
    setPickedPresetId(preset.id);
    if (usePresetSpeed) props.modelPresets?.onApply(preset, true);
    else props.modelPresets?.onApply(preset);
    setIsMenuOpen(false);
  };

  const handleInstanceModelChange = (instanceId: ProviderInstanceId, model: string) => {
    if (props.disabled) return;
    props.onInstanceModelChange(instanceId, model);
    if (!docked) {
      setIsMenuOpen(false);
      return;
    }
    // The column renders the new model's levels on commit.
    window.requestAnimationFrame(() => focusEffort("levels"));
  };

  const shortcutLabel = props.keybindings
    ? shortcutLabelForCommand(props.keybindings, "modelPicker.toggle")
    : null;
  const selectedEntries = props.selectedModels?.map((selection) => {
    const entry = props.instanceEntries.find(
      (candidate) => candidate.instanceId === selection.instanceId,
    );
    const model = resolveModelPickerSelectedModel({
      driverKind: entry?.driverKind,
      model: selection.model,
      options: props.modelOptionsByInstance.get(selection.instanceId) ?? [],
    });
    return {
      ...selection,
      entry,
      label: model
        ? withUnavailable(getTriggerDisplayModelName(model, entry?.driverKind), model.isUnavailable)
        : selection.model,
      fullLabel: model
        ? withUnavailable(getDisplayModelName(model), model.isUnavailable)
        : selection.model,
    };
  });
  const multipleLabel = selectedEntries
    ? selectedEntries.length === 0
      ? gt`Choose models`
      : selectedEntries.length > 2
        ? gt`${plural(
            { count: selectedEntries.length - 2 },
            {
              one: part`${{
                models: selectedEntries
                  .slice(0, 2)
                  .map((selection) => selection.label)
                  .join(", "),
              }}, ${{ count: selectedEntries.length - 2 }} more`,
              other: part`${{
                models: selectedEntries
                  .slice(0, 2)
                  .map((selection) => selection.label)
                  .join(", "),
              }}, ${{ count: selectedEntries.length - 2 }} more`,
            },
          )}`
        : selectedEntries.map((selection) => selection.label).join(", ")
    : undefined;
  const allModelNames = selectedEntries
    ? selectedEntries.map((selection) => selection.fullLabel).join(", ") || gt`Choose models`
    : undefined;
  const triggerTooltipContent = [
    props.triggerLabel ?? allModelNames ?? triggerLabel,
    props.triggerDetail,
    shortcutLabel,
  ]
    .filter(Boolean)
    .join(" · ");

  const triggerText = props.triggerLabel ?? multipleLabel ?? currentPreset?.name ?? triggerTitle;
  const triggerTextProps = {
    className: cn(
      "min-w-0 flex-1 overflow-hidden truncate",
      // Long names such as "Fusion (Claude Opus 5.5 Medium + SWE-2 High)" would push the composer.
      props.isComposerOwned && "max-w-56",
    ),
    "data-chat-provider-model-picker-label": "true",
  } as const;

  const picker = (
    <ModelPickerContent
      searchInputRef={searchInputRef}
      environmentId={props.environmentId}
      workspaceCwd={props.workspaceCwd ?? null}
      activeInstanceId={activeInstanceId}
      model={props.model}
      {...(props.selectedModels !== undefined ? { selectedModels: props.selectedModels } : {})}
      {...(props.onToggleModel
        ? {
            onToggleModel: (instanceId: ProviderInstanceId, model: string) => {
              if (!props.disabled) props.onToggleModel?.(instanceId, model);
            },
          }
        : {})}
      lockedProvider={props.lockedProvider}
      lockedContinuationGroupKey={props.lockedContinuationGroupKey ?? null}
      instanceEntries={props.instanceEntries}
      {...(props.keybindings ? { keybindings: props.keybindings } : {})}
      modelOptionsByInstance={props.modelOptionsByInstance}
      terminalOpen={props.terminalOpen ?? false}
      onRequestClose={() => setIsMenuOpen(false)}
      {...(props.onOpenProviderSetup ? { onOpenProviderSetup: props.onOpenProviderSetup } : {})}
      {...(props.onAddProvider
        ? {
            onAddProvider: () => {
              setIsMenuOpen(false);
              props.onAddProvider?.();
            },
          }
        : {})}
      getModelDisabledReason={(instanceId, model) =>
        props.disabled
          ? gt`Model picker is disabled`
          : (props.getModelDisabledReason?.(instanceId, model) ?? null)
      }
      onInstanceModelChange={handleInstanceModelChange}
      {...(props.modelPresets
        ? {
            modelPresets: {
              ...props.modelPresets,
              onApply: applyPreset,
            },
          }
        : {})}
      {...(docked
        ? {
            docked,
            onFocusEffort: () => void focusEffort("any"),
            // Inside the fixed height, so switching to or from a ChatGPT plan never resizes it.
            ...(props.selectedModels === undefined
              ? { listFooter: <ChatGptSharingControl provider={activeEntry?.snapshot ?? null} /> }
              : {}),
          }
        : {})}
    />
  );

  const catalog = (
    <>
      {props.effortColumn ? (
        <DockedPickerContext value={{ modelLabel: triggerTitle }}>
          <div className="flex w-190 max-h-(--available-height) max-w-[min(calc(100vw-1.5rem),var(--available-width))] flex-col">
            {/* One fixed height, so a model with more options never resizes the popup. Short
                  windows shrink it and keep the footer. */}
            <div className="flex h-120 min-h-0 max-sm:flex-col">
              {picker}
              <div
                data-model-picker-effort
                className="flex min-h-0 w-44 flex-col border-l border-border/70 bg-muted/40 sm:shrink-0 max-sm:h-44 max-sm:max-h-[45%] max-sm:w-full max-sm:border-t max-sm:border-l-0"
                onKeyDown={(event) => {
                  if (event.key !== "ArrowLeft" || event.altKey || event.ctrlKey || event.metaKey)
                    return;
                  event.preventDefault();
                  event.stopPropagation();
                  searchInputRef.current?.focus();
                }}
              >
                {props.effortColumn}
              </div>
            </div>
            {props.footer}
          </div>
        </DockedPickerContext>
      ) : (
        picker
      )}
      {props.selectedModels === undefined && !docked ? (
        <ChatGptSharingControl provider={activeEntry?.snapshot ?? null} />
      ) : null}
    </>
  );

  return (
    <Popover
      open={isMenuOpen}
      onOpenChange={(open) => {
        if (props.disabled) {
          setIsMenuOpen(false);
          return;
        }
        setIsMenuOpen(open);
      }}
      onOpenChangeComplete={(open) => {
        const target = initialTarget.current;
        initialTarget.current = null;
        if (open && docked && target) openTarget(target);
        if (!open) setCatalogMode(null);
      }}
    >
      <PopoverTrigger
        render={
          <ComposerControl
            ref={triggerRef}
            aria-label={[
              props.triggerAriaLabel ??
                props.triggerLabel ??
                allModelNames ??
                currentPreset?.name ??
                triggerLabel,
              currentPreset ? triggerLabel : null,
              props.triggerDetail,
            ]
              .filter(Boolean)
              .join(", ")}
            size={size}
            data-chat-provider-model-picker="true"
            data-composer-shortcut={props.triggerShortcuts}
            onClick={(event) => {
              if (!docked) return;
              const target = takeOpenTarget(triggerRef.current);
              if (!target) return;
              setCatalogMode("advanced");
              if (!isMenuOpen) {
                initialTarget.current = target;
                return;
              }
              // A shortcut aimed at the open picker moves within it instead of closing it.
              (
                event as typeof event & { preventBaseUIHandler?: () => void }
              ).preventBaseUIHandler?.();
              if (showQuickPresets) popupRef.current?.focus({ preventScroll: true });
              window.requestAnimationFrame(() => openTarget(target));
            }}
            className={cn(
              "min-w-0 shrink justify-between whitespace-nowrap",
              props.compact
                ? "max-w-42 shrink-0"
                : !props.isComposerOwned && "max-w-48 sm:max-w-56",
              props.triggerClassName,
            )}
            disabled={props.disabled}
          />
        }
      >
        <span
          className={cn("flex min-w-0 flex-1 items-center", size === "xs" ? "gap-1" : "gap-1.5")}
        >
          {selectedEntries && props.triggerLabel === undefined ? (
            <span
              data-chat-provider-model-picker-icon
              className="flex shrink-0 items-center -space-x-1"
              aria-hidden="true"
            >
              {selectedEntries
                .slice(0, 3)
                .map((selection) =>
                  selection.entry ? (
                    <ProviderInstanceIcon
                      key={`${selection.instanceId}:${selection.model}`}
                      driverKind={selection.entry.driverKind}
                      displayName={selection.entry.displayName}
                      accentColor={selection.entry.accentColor}
                      acpRegistryAgentId={selection.entry.acpRegistryAgentId}
                      acpRegistryIconUrl={selection.entry.acpRegistryIconUrl}
                      className="size-4 rounded-full bg-(--chat-composer-glass-surface,var(--background)) ring-2 ring-(--chat-composer-glass-surface,var(--background))"
                      iconClassName="size-4"
                    />
                  ) : null,
                )}
              {selectedEntries.length > 3 ? (
                <span className="relative z-30 flex size-4 items-center justify-center rounded-full bg-(--chat-composer-glass-surface,var(--background)) text-3xs ring-2 ring-(--chat-composer-glass-surface,var(--background))">
                  +{selectedEntries.length - 3}
                </span>
              ) : null}
            </span>
          ) : activeEntry && props.triggerLabel === undefined ? (
            // Narrow compacted composers hide the provider icon before truncating the name.
            <span data-chat-provider-model-picker-icon className="contents">
              <ProviderInstanceIcon
                driverKind={activeEntry.driverKind}
                displayName={activeEntry.displayName}
                accentColor={activeEntry.accentColor}
                acpRegistryAgentId={activeEntry.acpRegistryAgentId}
                acpRegistryIconUrl={activeEntry.acpRegistryIconUrl}
                showBadge={showInstanceBadge}
                badgeText={providerInstancePickerBadge(activeEntry, props.instanceEntries)}
                className="size-4"
                iconClassName={cn("size-4", props.activeProviderIconClassName)}
                indicatorBackground={props.instanceIndicatorBackground ?? "var(--contrast-input)"}
                badgeClassName={cn(
                  "right-[-0.125rem] bottom-[-0.125rem] h-3 min-w-3 px-0.5 text-5xs",
                  size === "xs" && "shadow-none",
                )}
              />
            </span>
          ) : null}
          {props.isComposerOwned ? (
            <span {...triggerTextProps}>{triggerText}</span>
          ) : (
            <SharedTooltipTrigger
              render={<span {...triggerTextProps} />}
              label={triggerTooltipContent}
            >
              {triggerText}
            </SharedTooltipTrigger>
          )}
          {currentPreset ? null : props.triggerSuffix}
          {hasQuickPresets || props.showTriggerChevron ? (
            <ChevronDownIcon
              aria-hidden="true"
              className="size-3! shrink-0"
              data-composer-control-chevron=""
            />
          ) : null}
          {selectedModel?.isUnavailable && !selectedEntries && props.triggerLabel === undefined ? (
            <Badge variant="outline" size="sm">
              <T context="badge on a model that cannot be selected">Unavailable</T>
            </Badge>
          ) : null}
        </span>
      </PopoverTrigger>
      <PopoverPopup
        {...(props.isComposerOwned ? composerFloatingLayerProps : {})}
        ref={(popup) => {
          popupRef.current = popup;
          const unlock = lockBackgroundScroll(popup);
          return () => {
            popupRef.current = null;
            unlock?.();
          };
        }}
        initialFocus={
          isCoarsePointer
            ? popupRef
            : showQuickPresets
              ? () =>
                  popupRef.current?.querySelector<HTMLElement>(
                    '[data-quick-preset][aria-pressed="true"]:not(:disabled)',
                  ) ??
                  popupRef.current?.querySelector<HTMLElement>(
                    "[data-quick-preset]:not(:disabled)",
                  ) ??
                  popupRef.current?.querySelector<HTMLElement>(
                    "[data-cascade-row]:not(:disabled)",
                  ) ??
                  popupRef.current
              : searchInputRef
        }
        align={hasQuickPresets ? "start" : (props.popupAlign ?? "start")}
        // Docked, the popup opens above the composer and slides over it when that space is short,
        // so a short window gets its full height (Floating UI sizes to the viewport) instead of a sliver.
        side={docked ? "top" : "bottom"}
        {...(docked || hasQuickPresets
          ? { collisionAvoidance: { side: "shift", align: "shift" } as const }
          : {})}
        className="before:hidden"
        variant={catalogMode === "columns" && !props.automatic ? "bare" : "default"}
        padding="none"
        touchBackdrop
      >
        {props.automatic ? (
          <div className="border-b border-border/70 p-1">
            <Button
              variant={props.automatic.selected ? "secondary" : "ghost-muted"}
              size="sm"
              className="w-full justify-start"
              aria-pressed={props.automatic.selected}
              onClick={() => {
                props.automatic?.onSelect();
                setIsMenuOpen(false);
              }}
            >
              <T>Automatic</T>
            </Button>
          </div>
        ) : null}
        {showQuickPresets && props.modelPresets ? (
          <div
            // Natural height: the columns stretch to the taller of the preset list and the
            // catalog, so opening All models widens the menu without a jump or empty space.
            className={cn(
              "flex max-h-(--available-height) w-max",
              catalogMode === "columns" && "dropdown-glass rounded-lg",
            )}
          >
            {catalogMode !== "steps" ? (
              <div className="flex min-h-0 shrink-0">
                <QuickPresetPicker
                  environmentId={props.environmentId}
                  presets={presets}
                  activeInstanceId={props.activeInstanceId}
                  selectedPresetId={currentPreset?.id}
                  currentSelection={currentPresetSelection}
                  defaultSelection={props.presetDefaultSelection}
                  entries={props.instanceEntries}
                  keybindings={props.keybindings}
                  terminalOpen={props.terminalOpen ?? false}
                  getModelDisabledReason={(id, model) =>
                    props.getModelDisabledReason?.(id, model) ??
                    (props.lockedProvider !== null &&
                    !props.instanceEntries.some(
                      (entry) =>
                        entry.instanceId === id &&
                        entry.driverKind === props.lockedProvider &&
                        (props.lockedContinuationGroupKey == null ||
                          entry.continuationGroupKey === props.lockedContinuationGroupKey),
                    )
                      ? gt`Unavailable`
                      : null)
                  }
                  onApply={applyPreset}
                  preservePresetSpeed={props.modelPresets.preservePresetSpeed}
                  catalogOpen={catalogMode === "columns"}
                  onShowAll={openCascade}
                  onScopeChange={setCascadeScope}
                  onAdvanced={openAdvanced}
                />
              </div>
            ) : null}
            {catalogMode === "columns" || catalogMode === "steps" ? (
              <ModelPickerCascade
                key={cascadeScope ?? "all"}
                scope={cascadeScope}
                entries={props.instanceEntries}
                models={props.modelOptionsByInstance}
                current={props.modelPresets.current}
                stacked={catalogMode === "steps"}
                getDisabledReason={(id, model) =>
                  props.getModelDisabledReason?.(id, model) ??
                  (props.lockedProvider !== null &&
                  !props.instanceEntries.some(
                    (entry) =>
                      entry.instanceId === id &&
                      entry.driverKind === props.lockedProvider &&
                      (props.lockedContinuationGroupKey == null ||
                        entry.continuationGroupKey === props.lockedContinuationGroupKey),
                  )
                    ? gt`Unavailable`
                    : null)
                }
                onApply={(selection) => {
                  if (props.disabled) return;
                  if (props.onCombinationSelect) props.onCombinationSelect(selection);
                  else props.onInstanceModelChange(selection.instanceId, selection.model);
                  setIsMenuOpen(false);
                }}
                onBack={() => {
                  setCatalogMode(null);
                  requestAnimationFrame(() =>
                    popupRef.current
                      ?.querySelector<HTMLElement>("[data-model-cascade-trigger]")
                      ?.focus(),
                  );
                }}
                onAdvanced={openAdvanced}
              />
            ) : null}
          </div>
        ) : (
          catalog
        )}
      </PopoverPopup>
    </Popover>
  );
});
