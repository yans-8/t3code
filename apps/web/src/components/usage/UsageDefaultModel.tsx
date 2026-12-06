import {
  AuthSettingsWriteScope,
  defaultInstanceIdForDriver,
  ProviderDriverKind,
  MODEL_PRESET_NAME_MAX_LENGTH,
  type EnvironmentId,
  type ModelSelection,
  type ProviderInstanceId,
  type ServerProvider,
} from "@t3tools/contracts";
import {
  createModelSelection,
  modelSelectionsEqual,
  pickModelSelection,
} from "@t3tools/shared/model";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { T, useGT, useMessages } from "gt-react";
import { useState, type ReactNode } from "react";

import { randomUUID } from "~/lib/utils";

import {
  useEnvironmentModelPresets,
  usePrimarySettings,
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
import {
  ComposerEffortColumn,
  ComposerSpeedButton,
  describeComposerEffort,
} from "../chat/ComposerModelEffort";
import type { TraitsSelectionInput } from "../chat/TraitsPicker";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import { resolveDefaultModelSettingsPresentation } from "../settings/ProjectDefaultsSettings.logic";
import { SettingsScopeProvider } from "../settings/SettingsScopeContext";
import { SETTINGS_PICKER_TRIGGER_CLASSNAME } from "../settings/settingsLayout";
import { useScopedModelDisabledReason } from "../settings/useScopedModelAvailability";
import { useScopedSettings, useUpdateScopedSettings } from "../settings/useScopedSettings";
import { Input } from "../ui/input";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";
import { limitWhen } from "./UsageBarMeta";
import { usageCapacityPlan } from "./capacityTimeline";
import { modelAccountRecommendationCapacity, SONAM_CODEX_ACCOUNT } from "./usageLimitVisibility";

interface UsageDefaultModelProps {
  readonly children?: ReactNode;
  readonly environmentId: EnvironmentId;
  readonly providers: readonly ServerProvider[];
  readonly now?: number;
  readonly recommendationAccounts?: ReadonlySet<ProviderInstanceId>;
  readonly environmentLabel?: string | undefined;
}

function RefillWhen({
  entry,
  now,
}: {
  readonly entry: { readonly displayName: string; readonly snapshot: ServerProvider };
  readonly now: number;
}) {
  const gt = useGT();
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  const weekly = entry.snapshot.usageLimits?.windows.find(
    (window) => window.kind === "weekly" && !window.modelIds,
  );
  if (!weekly?.resetsAt || Date.parse(weekly.resetsAt) <= now) return null;
  return (
    <>
      {" "}
      ·{" "}
      {gt("{name} refills {when}", {
        name: entry.displayName,
        when: limitWhen(weekly.resetsAt, now, timestampFormat),
      })}
    </>
  );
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
  const [draft, setDraft] = useState<ModelSelection | null>();
  const [savingPreset, setSavingPreset] = useState(false);
  const editingPreset = presets.find((preset) => preset.id === presetId);
  const automatic =
    draft === null || (draft === undefined && settings.defaultModelSelection === null);
  const current = draft === undefined ? (automatic ? null : selection) : draft;
  const name = (presetName ?? editingPreset?.name ?? "").trim();
  const options = getCustomModelOptionsByInstance(
    settings,
    providers,
    current?.instanceId,
    current?.model,
  );
  const disabledReason = useScopedModelDisabledReason(settings, entries);
  const [namingPreset, setNamingPreset] = useState(false);
  const pickable = entries.filter(
    (entry) =>
      isProviderInstancePickerReady(entry) &&
      options.get(entry.instanceId)?.some((model) => !model.isUnavailable),
  );
  const active = entries.find((entry) => entry.instanceId === current?.instanceId);
  const automaticSummary =
    automatic && settings.defaultModelSelection === null && selection
      ? resolveModelPresetState({
          preset: { id: "automatic", name: gt("Automatic"), modelSelection: selection },
          entries,
          resolve: m,
        }).summary
      : null;
  const canSaveModel = Boolean(
    current &&
    active &&
    pickable.includes(active) &&
    !disabledReason(current.instanceId, current.model),
  );
  const isDefault = automatic
    ? settings.defaultModelSelection === null
    : Boolean(
        current &&
        settings.defaultModelSelection &&
        modelSelectionsEqual(current, settings.defaultModelSelection),
      );
  const loadPreset = (id: string | null, model: ModelSelection | null) => {
    setPresetId(id);
    setDraft(model);
    setPresetName(null);
    setNamingPreset(false);
  };
  const traits: TraitsSelectionInput | null =
    current && active && pickable.includes(active)
      ? {
          instanceId: active.instanceId,
          provider: active.driverKind,
          models: active.models,
          model: current.model,
          modelOptions: current.options,
          allowPromptInjectedEffort: false,
          onModelOptionsChange: (options) =>
            setDraft(createModelSelection(current.instanceId, current.model, options)),
        }
      : null;
  const effort = describeComposerEffort(traits, settings.effortDisplay, "sm", m);

  const savePreset = async (newName: string, id?: string) => {
    if (!writable || !canSaveModel || !current || savingPreset) return;
    setSavingPreset(true);
    const savedId = id ?? randomUUID();
    const saved = { id: savedId, name: newName, modelSelection: current };
    const result = await updatePresets((existing) =>
      id ? existing.map((preset) => (preset.id === id ? saved : preset)) : [...existing, saved],
    );
    setSavingPreset(false);
    if (result?._tag === "Success") loadPreset(savedId, current);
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
                pointsPerHour: capacity.pointsPerHour ?? 0,
                resetPriority: capacity.resetPriority,
                capacityPlan:
                  entry.driverKind === "codex" &&
                  entry.instanceId !== SONAM_CODEX_ACCOUNT &&
                  entry.snapshot.usageLimits
                    ? usageCapacityPlan(entry.snapshot.usageLimits, now)
                    : null,
              },
            ];
          })
          // Most urgent spare first: points per hour left before each weekly refill.
          .toSorted((a, b) => b.pointsPerHour - a.pointsPerHour)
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
            {now !== undefined && recommendations[0] ? (
              <RefillWhen entry={recommendations[0].entry} now={now} />
            ) : null}
          </div>
          <div className="flex flex-wrap gap-2">
            {recommendations.map(({ entry, model, spendable, capacityPlan }, index) => (
              <Button
                key={entry.instanceId}
                variant={index === 0 ? "secondary" : "outline"}
                size="sm"
                disabled={!writable || savingPreset}
                onClick={() => {
                  loadPreset(null, pickModelSelection(selection, entry.instanceId, model.slug));
                }}
              >
                {entry.displayName} · {model.name}
                <span className="text-xs text-muted-foreground">
                  {capacityPlan
                    ? gt("{percent}% to use", { percent: spendable })
                    : spendable > 0
                      ? gt("{percent}% spare", { percent: spendable })
                      : gt("On pace")}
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
        <div className="flex flex-wrap items-center gap-2">
          <ProviderModelPicker
            environmentId={environmentId}
            activeInstanceId={
              current?.instanceId ??
              selection?.instanceId ??
              pickable[0]?.instanceId ??
              defaultInstanceIdForDriver(ProviderDriverKind.make("codex"))
            }
            model={current?.model ?? ""}
            lockedProvider={null}
            instanceEntries={entries}
            modelOptionsByInstance={options}
            triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
            triggerAriaLabel={gt("New-thread default")}
            showTriggerChevron
            {...(automatic ? { triggerLabel: gt("Automatic") } : {})}
            triggerSuffix={effort.suffix}
            triggerDetail={effort.detail}
            disabled={!writable || savingPreset}
            getModelDisabledReason={disabledReason}
            automatic={{
              selected: automatic,
              onSelect: () => loadPreset(null, null),
            }}
            effortColumn={<ComposerEffortColumn traits={traits} />}
            footer={
              traits ? (
                <div className="border-t border-border/70 px-3 py-2">
                  <ComposerSpeedButton
                    traits={traits}
                    size="sm"
                    disabled={!writable || savingPreset}
                  />
                </div>
              ) : null
            }
            quickPresets
            modelPresets={{
              current,
              preservePresetSpeed: true,
              onApply: (preset) => loadPreset(preset.id, preset.modelSelection),
            }}
            onCombinationSelect={setDraft}
            onInstanceModelChange={(instanceId, model) =>
              setDraft(pickModelSelection(current, instanceId, model))
            }
          />
          {writable ? (
            <Button
              size="sm"
              disabled={(!automatic && !canSaveModel) || isDefault || savingPreset}
              onClick={() => save(current)}
            >
              <T>Save default</T>
            </Button>
          ) : null}
        </div>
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
        {writable && editingPreset ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={
                !current ||
                !canSaveModel ||
                !name ||
                savingPreset ||
                (name === editingPreset.name &&
                  modelSelectionsEqual(current, editingPreset.modelSelection))
              }
              onClick={() => void savePreset(name, editingPreset.id)}
            >
              <T>Save preset changes</T>
            </Button>
          </div>
        ) : null}
        {automaticSummary ? (
          <p className="text-xs text-muted-foreground">{automaticSummary}</p>
        ) : null}
        {writable && canSaveModel && !savingPreset ? (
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
