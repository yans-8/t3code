import {
  AuthSettingsWriteScope,
  MODEL_PRESET_NAME_MAX_LENGTH,
  type EnvironmentId,
  type ModelSelection,
  type ProviderInstanceId,
  type ServerProvider,
} from "@t3tools/contracts";
import { selectableProviderOptionChoices } from "@t3tools/client-runtime/model-traits";
import {
  createModelSelection,
  modelSelectionsEqual,
  pickModelSelection,
} from "@t3tools/shared/model";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { T, useGT, useMessages } from "gt-react";
import { useRef, useState, type ReactNode } from "react";

import { randomUUID } from "~/lib/utils";

import {
  useEnvironmentModelPresets,
  useUpdateEnvironmentModelPresets,
} from "../../hooks/useSettings";
import { resolveNewChatDefault } from "../../lib/newChatDefault";
import { resolveModelPresetState } from "../../modelPresets";
import {
  getCustomModelOptionsByInstance,
  resolveEffectiveDefaultModelSelection,
} from "../../modelSelection";
import { providerInstanceEntriesFor, isProviderInstancePickerReady } from "../../providerInstances";
import { useEnvironmentScope } from "../../state/session";
import { ModelPresetFooter } from "../chat/ModelPresetRow";
import { type TraitsSelectionInput, useTraitsSelection } from "../chat/TraitsPicker";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import { resolveDefaultModelSettingsPresentation } from "../settings/ProjectDefaultsSettings.logic";
import { SettingsScopeProvider } from "../settings/SettingsScopeContext";
import { SETTINGS_PICKER_TRIGGER_CLASSNAME } from "../settings/settingsLayout";
import { useScopedModelDisabledReason } from "../settings/useScopedModelAvailability";
import { useScopedSettings, useUpdateScopedSettings } from "../settings/useScopedSettings";
import { Input } from "../ui/input";
import { Button } from "../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { toastManager } from "../ui/toast";
import { modelAccountRecommendationCapacity } from "./usageLimitVisibility";

interface UsageDefaultModelProps {
  readonly children?: ReactNode;
  readonly environmentId: EnvironmentId;
  readonly providers: readonly ServerProvider[];
  readonly now?: number;
  readonly recommendationAccounts?: ReadonlySet<ProviderInstanceId>;
  readonly environmentLabel?: string | undefined;
}

export function UsageDefaultModel(props: UsageDefaultModelProps) {
  return (
    <SettingsScopeProvider search={{ machine: props.environmentId }} onChange={() => {}}>
      <DefaultModelControls key={props.environmentId} {...props} />
    </SettingsScopeProvider>
  );
}

function DefaultModelControls({
  environmentId,
  providers,
  environmentLabel,
  children,
  now,
  recommendationAccounts,
}: UsageDefaultModelProps) {
  const gt = useGT();
  const m = useMessages();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const writable = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const entries = providerInstanceEntriesFor(providers, settings, null);
  const presets = useEnvironmentModelPresets(environmentId);
  const { selection: fallbackSelection, providerNote } = resolveDefaultModelSettingsPresentation(
    { entries, providers, settings, projectId: null },
    m,
  );
  const automaticSelection =
    settings.defaultModelSelection === null && now !== undefined
      ? resolveNewChatDefault(
          resolveProjectSettings({ ...settings, modelPresets: presets }, null),
          providers,
          null,
          now,
        )
      : null;
  const selection = automaticSelection
    ? resolveEffectiveDefaultModelSelection(settings, providers, automaticSelection)
    : fallbackSelection;
  const updatePresets = useUpdateEnvironmentModelPresets(environmentId);
  const [presetId, setPresetId] = useState<string | null>(null);
  const [presetName, setPresetName] = useState<string | null>(null);
  const [draft, setDraft] = useState<ModelSelection | null>(null);
  const [savingPreset, setSavingPreset] = useState(false);
  const editingPreset = presets.find((preset) => preset.id === presetId);
  const edited = draft ?? editingPreset?.modelSelection ?? selection;
  const name = (presetName ?? editingPreset?.name ?? "").trim();
  const options = getCustomModelOptionsByInstance(
    settings,
    providers,
    edited?.instanceId,
    edited?.model,
  );
  const disabledReason = useScopedModelDisabledReason(settings, entries);
  const [account, setAccount] = useState<string | null>(null);
  const [namingPreset, setNamingPreset] = useState(false);
  const accountTrigger = useRef<HTMLButtonElement>(null);
  const pickable = entries.filter(
    (entry) =>
      isProviderInstancePickerReady(entry) &&
      options.get(entry.instanceId)?.some((model) => !model.isUnavailable),
  );
  const selected = entries.find((entry) => entry.instanceId === edited?.instanceId);
  const active = pickable.find((entry) => entry.instanceId === account) ?? selected ?? pickable[0];
  const accounts = selected && !pickable.includes(selected) ? [selected, ...pickable] : pickable;
  const current = edited?.instanceId === active?.instanceId ? edited : null;

  const presetChoices = presets.map((preset) => ({
    preset,
    state: resolveModelPresetState({
      preset,
      entries,
      getModelDisabledReason: disabledReason,
      resolve: m,
    }),
  }));
  const canSave = Boolean(
    writable &&
    current &&
    active &&
    pickable.includes(active) &&
    !disabledReason(current.instanceId, current.model),
  );
  const isDefault = Boolean(
    current &&
    settings.defaultModelSelection &&
    modelSelectionsEqual(current, settings.defaultModelSelection),
  );
  const loadPreset = (id: string | null) => {
    setPresetId(id === "current-default" ? null : id);
    setDraft(null);
    setPresetName(null);
    setAccount(null);
    setNamingPreset(false);
  };

  const savePreset = async (newName: string, id?: string) => {
    if (!canSave || !current || savingPreset) return;
    setSavingPreset(true);
    const savedId = id ?? randomUUID();
    const saved = { id: savedId, name: newName, modelSelection: current };
    const result = await updatePresets((existing) =>
      id ? existing.map((preset) => (preset.id === id ? saved : preset)) : [...existing, saved],
    );
    setSavingPreset(false);
    if (result?._tag === "Success") loadPreset(savedId);
  };

  const recommendations =
    now === undefined
      ? []
      : pickable
          .flatMap((entry) => {
            if (recommendationAccounts && !recommendationAccounts.has(entry.instanceId)) return [];
            // Keep the current default's model when this account can run it. Otherwise use a catalog model.
            const models = entry.models.filter(
              (model) => !disabledReason(entry.instanceId, model.slug),
            );
            const model =
              models.find(({ slug }) => slug === selection?.model) ??
              models.find(({ isLegacy, isCustom }) => !isLegacy && !isCustom);
            if (!model) return [];
            const capacity = modelAccountRecommendationCapacity(entry.snapshot, model.slug, now);
            if (!capacity || capacity.spendable === null || capacity.spendable < 0) return [];
            return [
              {
                entry,
                model,
                spendable: capacity.spendable,
                points: capacity.points ?? 0,
                resetPriority: capacity.resetPriority,
              },
            ];
          })
          .toSorted(
            (a, b) => Number(b.resetPriority) - Number(a.resetPriority) || b.points - a.points,
          )
          .slice(0, 3);

  const save = (value: ModelSelection | null) => {
    const reason = value ? disabledReason(value.instanceId, value.model) : null;
    if (reason) {
      toastManager.add({
        type: "error",
        title: gt("Default model not saved"),
        description: reason,
      });
      return;
    }
    if (value === null) loadPreset(null);
    updateSettings({ defaultModelSelection: value });
  };

  return (
    <div className="flex flex-col gap-4">
      {recommendations.length > 0 ? (
        <div className="space-y-1">
          <div className="text-xs text-muted-foreground">
            <T>Recommended by capacity</T>
            {recommendations[0]?.resetPriority ? (
              <>
                {" "}
                · <T>Upcoming reset</T>
              </>
            ) : null}
          </div>
          <div className="flex flex-wrap gap-2">
            {recommendations.map(({ entry, model, spendable }, index) => (
              <Button
                key={entry.instanceId}
                variant={index === 0 ? "secondary" : "outline"}
                size="sm"
                disabled={!writable || savingPreset}
                onClick={() => {
                  loadPreset(null);
                  setDraft(pickModelSelection(selection, entry.instanceId, model.slug));
                  accountTrigger.current?.focus();
                }}
              >
                {entry.displayName} · {model.name}
                <span className="text-xs text-muted-foreground">
                  {spendable > 0 ? gt("{percent}% spare", { percent: spendable }) : gt("On pace")}
                </span>
              </Button>
            ))}
          </div>
        </div>
      ) : null}
      {children}
      <section className="space-y-3 border-t border-border/60 pt-3">
        <h2 className="flex flex-wrap items-baseline gap-x-2 text-sm font-medium">
          <T>New-thread default</T>
          {environmentLabel ? (
            <span className="text-xs font-normal text-muted-foreground">{environmentLabel}</span>
          ) : null}
        </h2>
        {presets.length > 0 ? (
          <div className="max-w-sm space-y-1">
            <div className="text-xs text-muted-foreground">
              <T>Configuration</T>
            </div>
            <Select
              value={editingPreset?.id ?? "current-default"}
              disabled={savingPreset}
              onValueChange={loadPreset}
            >
              <SelectTrigger size="sm" aria-label={gt("Configuration")}>
                <SelectValue>{editingPreset?.name ?? gt("Current default")}</SelectValue>
              </SelectTrigger>
              <SelectPopup alignItemWithTrigger={false}>
                <SelectItem value="current-default">
                  <T>Current default</T>
                </SelectItem>
                {presetChoices.map(({ preset, state }) => (
                  <SelectItem key={preset.id} value={preset.id}>
                    <span className="flex min-w-0 flex-col">
                      <span className="truncate">{preset.name}</span>
                      <span className="whitespace-normal text-xs text-muted-foreground">
                        {state.kind === "ready" ? state.summary : state.reason}
                      </span>
                    </span>
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </div>
        ) : null}
        {editingPreset ? (
          <label className="block max-w-sm space-y-1 text-xs text-muted-foreground">
            <span>
              <T>Preset name</T>
            </span>
            <Input
              size="sm"
              disabled={!writable || savingPreset}
              maxLength={MODEL_PRESET_NAME_MAX_LENGTH}
              value={presetName ?? editingPreset.name}
              onChange={(event) => setPresetName(event.target.value)}
            />
          </label>
        ) : null}
        {active ? (
          <div className="flex min-w-0 flex-wrap items-start gap-x-4 gap-y-2">
            <div className="grid min-w-0 basis-36 gap-1">
              <div className="text-xs text-muted-foreground">
                <T>Provider account</T>
              </div>
              <Select
                value={active.instanceId}
                disabled={!writable || savingPreset}
                onValueChange={(value) => {
                  setAccount(value);
                  setNamingPreset(false);
                }}
              >
                <SelectTrigger ref={accountTrigger} size="sm" aria-label={gt("Provider account")}>
                  <SelectValue>{active.displayName}</SelectValue>
                </SelectTrigger>
                <SelectPopup align="end" alignItemWithTrigger={false}>
                  {accounts.map((entry) => (
                    <SelectItem key={entry.instanceId} value={entry.instanceId}>
                      {entry.displayName}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </div>
            <div className="grid min-w-0 max-w-64 basis-44 grow gap-1">
              <div className="text-xs text-muted-foreground">
                <T>Model</T>
              </div>
              <ProviderModelPicker
                key={active.instanceId}
                environmentId={environmentId}
                activeInstanceId={active.instanceId}
                model={current?.model ?? ""}
                lockedProvider={null}
                instanceEntries={[active]}
                modelOptionsByInstance={options}
                triggerClassName={`${SETTINGS_PICKER_TRIGGER_CLASSNAME} h-8 w-full text-start sm:h-7`}
                triggerAriaLabel={gt("Model")}
                showTriggerChevron
                {...(!current ? { triggerLabel: gt("Choose a model") } : {})}
                disabled={!writable || savingPreset || !pickable.includes(active)}
                getModelDisabledReason={disabledReason}
                onInstanceModelChange={(instanceId, model) =>
                  setDraft(pickModelSelection(current, instanceId, model))
                }
              />
            </div>
            {current && pickable.includes(active) ? (
              <DefaultModelTraits
                instanceId={active.instanceId}
                provider={active.driverKind}
                models={active.models}
                model={current.model}
                modelOptions={current.options}
                allowPromptInjectedEffort={false}
                disabled={!writable || savingPreset}
                onModelOptionsChange={(options) =>
                  setDraft(createModelSelection(current.instanceId, current.model, options))
                }
              />
            ) : null}
          </div>
        ) : (
          <span className="text-xs text-muted-foreground">
            <T>No providers available</T>
          </span>
        )}
        {writable && active ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              disabled={!canSave || isDefault || savingPreset}
              onClick={() => save(current)}
            >
              <T>Use as new-thread default</T>
            </Button>
            {editingPreset ? (
              <Button
                size="sm"
                variant="outline"
                disabled={
                  !current ||
                  !canSave ||
                  !name ||
                  savingPreset ||
                  (name === editingPreset.name &&
                    modelSelectionsEqual(current, editingPreset.modelSelection))
                }
                onClick={() => void savePreset(name, editingPreset.id)}
              >
                <T>Save preset changes</T>
              </Button>
            ) : null}
            {settings.defaultModelSelection ? (
              <Button
                variant="ghost-muted"
                size="sm"
                disabled={savingPreset}
                onClick={() => {
                  accountTrigger.current?.focus({ preventScroll: true });
                  save(null);
                }}
              >
                <T>Use automatic default</T>
              </Button>
            ) : (
              <span className="text-xs text-muted-foreground">
                <T>Automatic default</T>
              </span>
            )}
          </div>
        ) : null}
        {writable && canSave && !savingPreset ? (
          <ModelPresetFooter
            naming={namingPreset ? { mode: "create" } : null}
            saveDisabledReason={null}
            onStartCreate={() => setNamingPreset(true)}
            onCancel={() => setNamingPreset(false)}
            onSubmit={(newName) => void savePreset(newName)}
          />
        ) : null}
        {!draft && !editingPreset && current && providerNote ? (
          <p className="text-xs text-muted-foreground">{providerNote}</p>
        ) : null}
      </section>
    </div>
  );
}

function DefaultModelTraits(props: TraitsSelectionInput & { disabled: boolean }) {
  const gt = useGT();
  const traits = useTraitsSelection(props);
  if (traits.modelIsUnavailable) return null;
  return traits.shownDescriptors.map((descriptor) => {
    const isSpeed = descriptor.id === "serviceTier" || descriptor.id === "fastMode";
    const label = isSpeed ? gt("Speed") : descriptor.label;
    const choices =
      descriptor.type === "select"
        ? selectableProviderOptionChoices(descriptor)
        : [
            { id: "off", label: isSpeed ? gt("Standard") : gt("Off") },
            { id: "on", label: isSpeed ? gt("Fast") : gt("On") },
          ];
    if (choices.length < 2) return null;
    const value =
      descriptor.type === "select"
        ? traits.selectValue(descriptor)
        : descriptor.currentValue === true
          ? "on"
          : "off";
    return (
      <div key={descriptor.id} className="grid min-w-24 gap-1">
        <div className="text-xs text-muted-foreground">{label}</div>
        <Select
          value={value}
          disabled={props.disabled}
          onValueChange={(next) => {
            if (!next || next === value) return;
            if (descriptor.type === "select") traits.changeSelect(descriptor, next);
            else traits.changeBoolean(descriptor.id, next === "on");
          }}
        >
          <SelectTrigger size="sm" aria-label={label}>
            <SelectValue>
              {choices.find((choice) => choice.id === value)?.label ?? value}
            </SelectValue>
          </SelectTrigger>
          <SelectPopup alignItemWithTrigger={false}>
            {choices.map((choice) => (
              <SelectItem key={choice.id} value={choice.id}>
                {choice.label}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      </div>
    );
  });
}
