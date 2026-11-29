import type { EnvironmentId } from "@t3tools/contracts";
import { MAX_STUCK_THREAD_MINUTES } from "@t3tools/contracts/settings";
import { useGT } from "gt-react";
import { useEffect, useState } from "react";

import { isElectron } from "../../env";
import {
  readWebPushSubscription,
  readWebPushSupport,
  sendTestToThisDevice,
  subscribeThisDevice,
  unsubscribeThisDevice,
} from "../../webPush/webPushDevice";
import { Button } from "../ui/button";
import { NumberField, NumberFieldGroup, NumberFieldInput } from "../ui/number-field";
import { Switch } from "../ui/switch";
import { toastManager } from "../ui/toast";
import { commitNumberFieldOnEnter } from "./commitNumberFieldOnEnter";
import { useSettingsScope } from "./SettingsScopeContext";
import { SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import { useScopedSettings, useUpdateScopedSettings } from "./useScopedSettings";

const NO_GROUPING: Intl.NumberFormatOptions = { useGrouping: false };

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Server-side push of Needs you to subscribed browsers, and this browser's subscription. */
export function WebPushSettings() {
  const scope = useSettingsScope();
  const enabled = useScopedSettings((settings) => settings.webPushEnabled);
  const isProjectScope = scope.scope.kind === "project" || scope.scope.kind === "checkout";
  const supported =
    scope.connectedEnvironments.length > 0 &&
    scope.connectedEnvironments.every(
      (target) => target.serverConfig?.environment.capabilities.webPush === true,
    );
  if (isProjectScope || !supported) return null;
  const environmentId = scope.target?.environmentId ?? null;
  return (
    <>
      <WebPushEnabledRow />
      {enabled ? <WebPushStuckRow /> : null}
      {enabled && !isElectron && environmentId !== null ? (
        <WebPushDeviceRow environmentId={environmentId} />
      ) : null}
    </>
  );
}

function WebPushEnabledRow() {
  const setting = useSearchableSetting();
  const gt = useGT();
  const enabled = useScopedSettings((settings) => settings.webPushEnabled);
  const updateSettings = useUpdateScopedSettings();
  return (
    <SettingsRow
      serverScoped
      settingKeys={["webPushEnabled"]}
      {...setting("web-push")}
      description={gt(
        "This machine sends a push to the phones and browsers you subscribe when a thread starts needing you: an approval, a question, or no progress. They get it even when T3 Code is closed there. Devices reach this machine over HTTPS, such as Tailscale.",
      )}
      control={
        <Switch
          checked={enabled}
          onCheckedChange={(checked) => updateSettings({ webPushEnabled: Boolean(checked) })}
          aria-label={gt("Push notifications")}
        />
      }
    />
  );
}

function WebPushStuckRow() {
  const gt = useGT();
  const minutes = useScopedSettings((settings) => settings.webPushStuckMinutes);
  const updateSettings = useUpdateScopedSettings();
  return (
    <SettingsRow
      serverScoped
      settingKeys={["webPushStuckMinutes"]}
      title={gt("Push stuck threads after")}
      description={gt(
        "Minutes a running thread may go without progress before it is pushed as stuck. 0 never pushes stuck threads.",
      )}
      control={
        <NumberField
          value={minutes}
          min={0}
          max={MAX_STUCK_THREAD_MINUTES}
          step={1}
          format={NO_GROUPING}
          size="sm"
          className="w-20"
          onValueCommitted={(value) => {
            if (value === null || !Number.isInteger(value)) return;
            updateSettings({ webPushStuckMinutes: value });
          }}
        >
          <NumberFieldGroup>
            <NumberFieldInput
              aria-label={gt("Minutes before a stuck thread is pushed")}
              onKeyDown={commitNumberFieldOnEnter}
            />
          </NumberFieldGroup>
        </NumberField>
      }
    />
  );
}

function WebPushDeviceRow({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const setting = useSearchableSetting();
  const gt = useGT();
  const [support] = useState(readWebPushSupport);
  const [subscription, setSubscription] = useState<PushSubscription | null | "loading">(
    support === "supported" ? "loading" : null,
  );
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the browser's existing push subscription once when the row mounts; nothing polls
  useEffect(() => {
    if (support !== "supported") return;
    let cancelled = false;
    void readWebPushSubscription()
      .catch(() => null)
      .then((current) => {
        if (!cancelled) setSubscription(current);
      });
    return () => {
      cancelled = true;
    };
  }, [support]);

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setMessage(null);
    const failure = await work().then(
      () => null,
      (error: unknown) => errorText(error),
    );
    setBusy(false);
    if (failure !== null) setMessage(failure);
  };

  const hint =
    support === "ios-not-installed"
      ? gt(
          "On iPhone and iPad, push works only in the Home Screen app: tap Share, then Add to Home Screen, and open T3 Code from there.",
        )
      : support === "insecure"
        ? gt("Push needs this page over HTTPS, such as a Tailscale HTTPS address.")
        : support === "unsupported"
          ? gt("This browser does not support push notifications.")
          : null;

  const active = subscription === "loading" ? null : subscription;
  const description =
    message ??
    hint ??
    (active !== null
      ? gt("This device gets a push when a thread needs you.")
      : gt("Asks this browser for permission, then subscribes it to this machine's pushes."));

  return (
    <SettingsRow
      {...setting("web-push-device")}
      description={description}
      control={
        support !== "supported" ? null : active !== null ? (
          <div className="flex gap-2">
            <Button
              size="xs"
              variant="outline"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  const result = await sendTestToThisDevice(environmentId, active);
                  if (result.sent === 0) {
                    setMessage(
                      gt("The push service did not accept the test. Try Notify this device again."),
                    );
                    return;
                  }
                  toastManager.add({ type: "success", title: gt("Test notification sent") });
                })
              }
            >
              {gt("Send test")}
            </Button>
            <Button
              size="xs"
              variant="outline"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  await unsubscribeThisDevice(environmentId, active);
                  setSubscription(null);
                })
              }
            >
              {gt("Stop", { $context: "stop push notifications on this device" })}
            </Button>
          </div>
        ) : (
          <Button
            size="xs"
            variant="outline"
            disabled={busy || subscription === "loading"}
            onClick={() =>
              run(async () => {
                setSubscription(await subscribeThisDevice(environmentId));
              })
            }
          >
            {gt("Notify this device")}
          </Button>
        )
      }
    />
  );
}
