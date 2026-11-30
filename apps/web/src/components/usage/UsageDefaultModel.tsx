import {
  AuthSettingsWriteScope,
  type EnvironmentId,
  type ModelSelection,
  type ServerProvider,
} from "@t3tools/contracts";
import { pickModelSelection } from "@t3tools/shared/model";
import { T, useGT, useMessages } from "gt-react";
import { useRef, useState } from "react";

import { getCustomModelOptionsByInstance } from "../../modelSelection";
import { providerInstanceEntriesFor, isProviderInstancePickerReady } from "../../providerInstances";
import { useEnvironmentScope } from "../../state/session";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import { resolveDefaultModelSettingsPresentation } from "../settings/ProjectDefaultsSettings.logic";
import { SettingsScopeProvider } from "../settings/SettingsScopeContext";
import { SETTINGS_PICKER_TRIGGER_CLASSNAME } from "../settings/settingsLayout";
import { useScopedModelDisabledReason } from "../settings/useScopedModelAvailability";
import { useScopedSettings, useUpdateScopedSettings } from "../settings/useScopedSettings";
import { Button } from "../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { toastManager } from "../ui/toast";

interface UsageDefaultModelProps {
  readonly environmentId: EnvironmentId;
  readonly providers: readonly ServerProvider[];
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
}: UsageDefaultModelProps) {
  const gt = useGT();
  const m = useMessages();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const writable = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const entries = providerInstanceEntriesFor(providers, settings, null);
  const { selection, providerNote } = resolveDefaultModelSettingsPresentation(
    { entries, providers, settings, projectId: null },
    m,
  );
  const options = getCustomModelOptionsByInstance(
    settings,
    providers,
    selection?.instanceId,
    selection?.model,
  );
  const disabledReason = useScopedModelDisabledReason(settings, entries);
  const [account, setAccount] = useState<string | null>(null);
  const accountTrigger = useRef<HTMLButtonElement>(null);
  const pickable = entries.filter(
    (entry) =>
      isProviderInstancePickerReady(entry) &&
      options.get(entry.instanceId)?.some((model) => !model.isUnavailable),
  );
  const selected = entries.find((entry) => entry.instanceId === selection?.instanceId);
  const active = pickable.find((entry) => entry.instanceId === account) ?? selected ?? pickable[0];
  const accounts = selected && !pickable.includes(selected) ? [selected, ...pickable] : pickable;
  const current = selection?.instanceId === active?.instanceId ? selection : null;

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
    setAccount(null);
    updateSettings({ defaultModelSelection: value });
  };

  return (
    <section className="space-y-3 border-b border-border/60 pb-3">
      <h2 className="flex flex-wrap items-baseline gap-x-2 text-sm font-medium">
        <T>New-thread default</T>
        {environmentLabel ? (
          <span className="text-xs font-normal text-muted-foreground">{environmentLabel}</span>
        ) : null}
      </h2>
      {active ? (
        <div className="flex min-w-0 flex-wrap items-end gap-x-4 gap-y-2">
          <div className="min-w-0 basis-36 space-y-1">
            <div className="text-xs text-muted-foreground">
              <T>Provider account</T>
            </div>
            <Select value={active.instanceId} disabled={!writable} onValueChange={setAccount}>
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
          <div className="min-w-0 basis-44 space-y-1">
            <div className="text-xs text-muted-foreground">
              <T>Model or preset</T>
            </div>
            <ProviderModelPicker
              key={active.instanceId}
              environmentId={environmentId}
              activeInstanceId={active.instanceId}
              model={current?.model ?? ""}
              lockedProvider={null}
              instanceEntries={[active]}
              modelOptionsByInstance={options}
              triggerClassName={`${SETTINGS_PICKER_TRIGGER_CLASSNAME} w-full min-h-8 text-start sm:min-h-7`}
              triggerAriaLabel={gt("Model or preset")}
              showTriggerChevron
              {...(!current ? { triggerLabel: gt("Choose model or preset") } : {})}
              disabled={!writable || !pickable.includes(active)}
              getModelDisabledReason={disabledReason}
              onInstanceModelChange={(instanceId, model) =>
                save(pickModelSelection(current, instanceId, model))
              }
              modelPresets={{
                current,
                instanceId: active.instanceId,
                onApply: (preset) => save(preset.modelSelection),
              }}
            />
          </div>
          {writable && settings.defaultModelSelection !== null ? (
            <Button
              variant="ghost-muted"
              size="sm"
              onClick={() => {
                accountTrigger.current?.focus({ preventScroll: true });
                save(null);
              }}
            >
              <T>Use automatic default</T>
            </Button>
          ) : settings.defaultModelSelection === null && current ? (
            <span className="text-xs leading-8 text-muted-foreground sm:leading-7">
              <T>Automatic default</T>
            </span>
          ) : null}
        </div>
      ) : (
        <span className="text-xs text-muted-foreground">
          <T>No providers available</T>
        </span>
      )}
      {current && providerNote ? (
        <p className="text-xs text-muted-foreground">{providerNote}</p>
      ) : null}
    </section>
  );
}
