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
import { SONAM_CODEX_ACCOUNT, weeklyPlanCapacity } from "@t3tools/shared/usageLimits";
import { apiGrantBar, type ApiGrantRow } from "@t3tools/shared/apiGrants";
import { T, useGT, useLocale, useMessages } from "gt-react";
import { useState, type ReactNode } from "react";

import { randomUUID } from "~/lib/utils";

import {
  useEnvironmentModelPresets,
  useUpdateEnvironmentModelPresets,
} from "../../hooks/useSettings";
import { resolveNewChatDefault } from "../../lib/newChatDefault";
import { modelPresetMode, modelPresetSlots, resolveModelPresetState } from "../../modelPresets";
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
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import {
  isCapacityCandidate,
  rankCapacityAccounts,
  rankModelPresetAccounts,
} from "./recommendModelPreset";
import { UsageCapacityQueue } from "./UsageCapacityQueue";
import { capacityDate } from "./capacityCopy";
import { capacityAlerts } from "./usageCapacityAlerts";
import {
  type CapacityRow,
  UsageCapacityAlerts,
  UsageCapacitySummary,
  UsagePlanDetails,
} from "./UsageCapacityOverview";
import { barColor } from "./UsageLimits";
import { nextBankedResetExpiry } from "./usageResetDeadlines";

interface UsageDefaultModelProps {
  readonly children?: ReactNode;
  readonly environmentId: EnvironmentId;
  readonly providers: readonly ServerProvider[];
  readonly now?: number;
  readonly recommendationAccounts?: ReadonlySet<ProviderInstanceId>;
  readonly environmentLabel?: string | undefined;
  readonly apiGrants?: readonly ApiGrantRow[] | undefined;
  /** Secondary controls and warnings shown inside Plan details. */
  readonly details?: ReactNode;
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
  now: limitsNow,
  recommendationAccounts,
  apiGrants,
  details,
}: UsageDefaultModelProps) {
  const gt = useGT();
  const locale = useLocale();
  const m = useMessages();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const writable = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const entries = providerInstanceEntriesFor(providers, settings, null);
  const now =
    limitsNow === undefined
      ? undefined
      : providers.reduce(
          (latest, provider) =>
            Math.max(latest, Date.parse(provider.usageLimits?.checkedAt ?? "") || 0),
          limitsNow,
        );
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
  const [capacityPresetId, setCapacityPresetId] = useState<string | null>(null);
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
          preset: { id: "automatic", name: gt`Automatic`, modelSelection: selection },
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

  const slots = modelPresetSlots(presets, entries).filter(
    ({ name }) => modelPresetMode(name) !== null,
  );
  const capacityPreset =
    slots.find(({ id }) => id === capacityPresetId) ??
    slots.find(({ name }) => modelPresetMode(name) === "build") ??
    slots[0];
  const ranked =
    now === undefined
      ? []
      : capacityPreset
        ? rankModelPresetAccounts(capacityPreset, entries, now, disabledReason, m)
        : rankCapacityAccounts(entries, now, (entry) => {
            const models = entry.models.filter(
              (model) => !disabledReason(entry.instanceId, model.slug),
            );
            const model =
              models.find(({ slug }) => slug === selection?.model) ??
              models.find(({ isLegacy, isCustom }) => !isLegacy && !isCustom);
            return model ? { model: model.slug, preset: null } : null;
          });
  const capacityAccounts = ranked.filter(
    ({ entry }) => !recommendationAccounts || recommendationAccounts.has(entry.instanceId),
  );
  const credits =
    now === undefined
      ? []
      : (apiGrants ?? [])
          .flatMap((credit) => {
            const instanceId = credit.id === "yan" ? "opencode_opencode_yan" : "opencode_sonam";
            if (
              !pickable.some(
                (entry) => entry.instanceId === instanceId && entry.driverKind === "opencode",
              )
            )
              return [];
            const { endsAt, remainingUsd } = credit;
            return !credit.stale &&
              endsAt !== null &&
              endsAt > now &&
              remainingUsd !== null &&
              remainingUsd > 0 &&
              (credit.projection || endsAt - now <= 7 * 86_400_000)
              ? [{ ...credit, endsAt, remainingUsd }]
              : [];
          })
          .sort((a, b) => a.endsAt - b.endsAt);

  // The calm view: capacity rows and critical alerts up top, the queue and plan in Plan details.
  // Rows keep a fixed order (Yan's Codex, Sonam's Codex, then the rest) so they do not jump as
  // ranking changes; the Use next badge carries the ranking.
  const rowOrder = (id: string) => (id === "codex" ? 0 : id === SONAM_CODEX_ACCOUNT ? 1 : 2);
  const shownAccounts = capacityAccounts
    .filter(({ duplicate }) => !duplicate)
    .toSorted((a, b) => rowOrder(a.entry.instanceId) - rowOrder(b.entry.instanceId));
  const nextId = capacityAccounts.find((row) => isCapacityCandidate(row))?.entry.instanceId;
  const yanGrant = apiGrants?.find((grant) => grant.id === "yan" && grant.remainingUsd !== null);
  const grantDay = new Intl.DateTimeFormat(locale, {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
  const grantDollars = new Intl.NumberFormat(locale, {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  });
  const capacityRows: CapacityRow[] = [
    ...shownAccounts.map(({ entry, capacity }) => {
      const { remaining, paceSpare, refill, status } = capacity;
      return {
        key: entry.instanceId,
        label: entry.displayName,
        value:
          remaining === null
            ? gt`Unverified`
            : status === "stale"
              ? gt`${{ percent: remaining }}% last reported`
              : gt`${{ percent: remaining }}% left`,
        percent: remaining,
        timeLeft: remaining !== null && paceSpare !== null ? remaining - paceSpare : null,
        when:
          refill === null || now === undefined || refill <= now
            ? null
            : gt`Refills ${{ date: capacityDate(refill, locale) }}`,
        refillAt: refill === null || now === undefined || refill <= now ? null : refill,
        // Same weekly plan scale as the provider bars (Codex Pro 200 and Claude Max are 2x Pro 100).
        planCapacity: weeklyPlanCapacity(
          { driver: entry.snapshot.driver, plan: entry.snapshot.auth?.label },
          { kind: "weekly", id: "seven_day" },
        ),
        next: entry.instanceId === nextId,
        color: barColor(entry.driverKind),
      };
    }),
    ...(yanGrant && yanGrant.remainingUsd !== null && now !== undefined
      ? [
          {
            key: "api:yan",
            label: gt`Yan API credit`,
            value: gt`${{ amount: grantDollars.format(yanGrant.remainingUsd) }} left`,
            percent: apiGrantBar(yanGrant, yanGrant.totalUsd ?? 0, now).remaining,
            timeLeft: apiGrantBar(yanGrant, yanGrant.totalUsd ?? 0, now).timeLeft,
            when:
              yanGrant.endsAt === null
                ? null
                : gt`Ends ${{ date: grantDay.format(yanGrant.endsAt) }}`,
            refillAt: null,
            planCapacity: 0,
            next: false,
            color: "var(--color-success)",
          },
        ]
      : []),
  ];
  const alerts =
    now === undefined
      ? []
      : capacityAlerts(
          shownAccounts.map(({ entry, capacity, ready }) => ({
            id: entry.instanceId,
            label: entry.displayName,
            reliable:
              ready &&
              capacity.status !== "stale" &&
              capacity.status !== "unknown" &&
              capacity.status !== "unavailable",
            refill: capacity.refill,
            paceSpare: capacity.paceSpare,
            bankedResetExpiry: nextBankedResetExpiry(entry.snapshot.usageLimits?.resetCredits, now),
            // An announced reset matters only when it lands before the account's own refill.
            globalReset:
              capacity.globalReset !== null &&
              (capacity.refill === null || capacity.globalReset < capacity.refill)
                ? capacity.globalReset
                : null,
          })),
          yanGrant
            ? [
                {
                  id: yanGrant.id,
                  label: yanGrant.label,
                  endsAt: yanGrant.endsAt,
                  unusedUsd: yanGrant.projection?.unusedUsd ?? null,
                },
              ]
            : [],
          now,
        );

  const save = (value: ModelSelection | null) => {
    const reason = value ? disabledReason(value.instanceId, value.model) : null;
    if (reason) {
      toastManager.add({
        type: "error",
        title: gt`Default model not saved`,
        description: reason,
      });
      return;
    }
    updateSettings({ defaultModelSelection: value });
  };

  return (
    <div className="flex flex-col gap-4">
      {now !== undefined ? (
        <>
          <UsageCapacityAlerts alerts={alerts} />
          <UsageCapacitySummary rows={capacityRows} environmentLabel={environmentLabel} />
          <UsagePlanDetails>
            <UsageCapacityQueue
              accounts={capacityAccounts.map(({ entry, capacity, route, duplicate, ready }) => ({
                id: entry.instanceId,
                label: entry.displayName,
                model: route
                  ? (entry.models.find(({ slug }) => slug === route.model)?.name ?? route.model)
                  : null,
                capacity,
                duplicate,
                ready,
                bankedCount: entry.snapshot.usageLimits?.resetCredits?.availableCount ?? 0,
              }))}
              credits={credits}
              environmentLabel={environmentLabel}
              presetPicker={
                capacityPreset && slots.length > 1 ? (
                  <Select value={capacityPreset.id} onValueChange={setCapacityPresetId}>
                    <SelectTrigger size="compact" aria-label={gt`Capacity preset`}>
                      <SelectValue>{capacityPreset.name}</SelectValue>
                    </SelectTrigger>
                    <SelectPopup alignItemWithTrigger={false}>
                      {slots.map(({ id, name }) => (
                        <SelectItem key={id} value={id}>
                          {name}
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                ) : (
                  capacityPreset?.name
                )
              }
              onPick={
                writable && !savingPreset
                  ? (id) => {
                      const row = capacityAccounts.find(
                        (account) => account.entry.instanceId === id,
                      );
                      if (!row || !isCapacityCandidate(row)) return;
                      loadPreset(
                        null,
                        row.route.preset?.modelSelection ??
                          pickModelSelection(selection, row.entry.instanceId, row.route.model),
                      );
                    }
                  : undefined
              }
            />
            {details}
          </UsagePlanDetails>
        </>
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
            triggerAriaLabel={gt`New-thread default`}
            showTriggerChevron
            {...(automatic ? { triggerLabel: gt`Automatic` } : {})}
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
