import { settlePromise } from "@t3tools/client-runtime/state/runtime";
import { useGT, useMessages } from "gt-react";
import { useState } from "react";

import { MAX_STUCK_THREAD_MINUTES, type NotificationSound } from "@t3tools/contracts/settings";

import {
  hasDesktopNotifications,
  hasNotificationSound,
  NOTIFICATION_MODE_LABELS,
  NOTIFICATION_SOUND_LABELS,
  type NotificationSoundKind,
  previewNotificationSound,
  unlockNotificationAudio,
} from "../../threadNotifications";
import { NumberField, NumberFieldGroup, NumberFieldInput } from "../ui/number-field";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { commitNumberFieldOnEnter } from "./commitNumberFieldOnEnter";
import { SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import { useScopedSettings, useUpdateScopedSettings } from "./useScopedSettings";
import { NtfySettings } from "./NtfySettings";
import { WebPushSettings } from "./WebPushSettings";

export function NotificationSettings() {
  const mode = useScopedSettings((settings) => settings.notificationMode);
  return (
    <>
      <NotificationModeSetting />
      {hasNotificationSound(mode) ? <NotificationSoundSettings /> : null}
      <StuckThreadSetting />
      <WebPushSettings />
      <NtfySettings />
    </>
  );
}

const NO_GROUPING: Intl.NumberFormatOptions = { useGrouping: false };

/** How long a running thread may stay silent before it joins Needs you with a Restart button. */
function StuckThreadSetting() {
  const searchableSetting = useSearchableSetting();
  const gt = useGT();
  const minutes = useScopedSettings((settings) => settings.stuckThreadMinutes);
  const updateSettings = useUpdateScopedSettings();
  return (
    <SettingsRow
      {...searchableSetting("stuck-thread-alert")}
      description={gt(
        "A running thread with no new activity for this many minutes joins Needs you, plays the Needs you sound and offers Restart, which stops the run and sends continue. 0 turns this off.",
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
            updateSettings({ stuckThreadMinutes: value });
          }}
        >
          <NumberFieldGroup>
            <NumberFieldInput
              aria-label={gt("Minutes without progress")}
              onKeyDown={commitNumberFieldOnEnter}
            />
          </NumberFieldGroup>
        </NumberField>
      }
    />
  );
}

function isNotificationSound(value: unknown): value is NotificationSound {
  return typeof value === "string" && Object.hasOwn(NOTIFICATION_SOUND_LABELS, value);
}

/** One sound for alerts that need the user, one for finished threads, which can be silent. */
function NotificationSoundSettings() {
  const searchableSetting = useSearchableSetting();
  const gt = useGT();
  const m = useMessages();
  const attention = useScopedSettings((settings) => settings.notificationAttentionSound);
  const completion = useScopedSettings((settings) => settings.notificationCompletionSound);
  const updateSettings = useUpdateScopedSettings();
  const picker = (
    kind: NotificationSoundKind,
    value: NotificationSound,
    label: string,
    onPick: (sound: NotificationSound) => void,
  ) => (
    <Select
      value={value}
      onValueChange={(next) => {
        if (!isNotificationSound(next)) return;
        onPick(next);
        previewNotificationSound(kind, next);
      }}
    >
      <SelectTrigger size="sm" className="w-full sm:w-28" aria-label={label}>
        <SelectValue>{m(NOTIFICATION_SOUND_LABELS[value])}</SelectValue>
      </SelectTrigger>
      <SelectPopup align="end" alignItemWithTrigger={false}>
        {Object.entries(NOTIFICATION_SOUND_LABELS).map(([sound, soundLabel]) => (
          <SelectItem key={sound} hideIndicator value={sound}>
            {m(soundLabel)}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
  return (
    <SettingsRow
      {...searchableSetting("notification-sounds")}
      description={gt(
        "Needs you plays when a thread asks for input or approval, fails, or hits a limit. Finished plays when a thread completes; choose None to keep completions quiet.",
      )}
      control={
        <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:items-center">
          <span className="flex items-center gap-2 text-xs text-muted-foreground">
            {gt("Needs you", { $context: "notification sound for threads waiting on the user" })}
            {picker("input", attention, gt("Needs you sound"), (sound) =>
              updateSettings({ notificationAttentionSound: sound }),
            )}
          </span>
          <span className="flex items-center gap-2 text-xs text-muted-foreground">
            {gt("Finished", { $context: "notification sound for completed threads" })}
            {picker("completion", completion, gt("Finished sound"), (sound) =>
              updateSettings({ notificationCompletionSound: sound }),
            )}
          </span>
        </div>
      }
    />
  );
}

function NotificationModeSetting() {
  const searchableSetting = useSearchableSetting();
  const gt = useGT();
  const m = useMessages();
  const mode = useScopedSettings((settings) => settings.notificationMode);
  const updateSettings = useUpdateScopedSettings();
  const [permissionMessage, setPermissionMessage] = useState<string | null>(null);
  const [requesting, setRequesting] = useState(false);

  return (
    <SettingsRow
      {...searchableSetting("thread-notifications")}
      description={
        permissionMessage ??
        gt(
          "System alerts when a thread finishes, fails, or needs input or approval. Applies to this device while T3 Code is open.",
        )
      }
      control={
        <Select
          value={mode}
          disabled={requesting}
          onValueChange={async (value) => {
            if (
              value !== "off" &&
              value !== "notifications" &&
              value !== "sound" &&
              value !== "notifications-and-sound"
            )
              return;
            setPermissionMessage(null);
            if (hasNotificationSound(value)) unlockNotificationAudio();
            if (hasDesktopNotifications(value)) {
              if (typeof Notification === "undefined" || !window.isSecureContext) {
                setPermissionMessage(
                  gt(
                    "Notifications need a supported browser over HTTPS, or the desktop app. Sound only is still available.",
                  ),
                );
                return;
              }
              setRequesting(true);
              const permission = await settlePromise(() => Notification.requestPermission());
              setRequesting(false);
              if (permission._tag === "Failure") {
                setPermissionMessage(
                  gt(
                    "Notifications are unavailable in this browser. Sound only is still available.",
                  ),
                );
                return;
              }
              if (permission.value !== "granted") {
                setPermissionMessage(
                  gt(
                    "Allow notifications in your browser or system settings, then choose this option again. Sound only is still available.",
                  ),
                );
                return;
              }
            }
            updateSettings({ notificationMode: value });
          }}
        >
          <SelectTrigger
            size="sm"
            className="w-full sm:w-56"
            aria-label={gt("Thread notifications")}
          >
            <SelectValue>{m(NOTIFICATION_MODE_LABELS[mode])}</SelectValue>
          </SelectTrigger>
          <SelectPopup align="end" alignItemWithTrigger={false}>
            {Object.entries(NOTIFICATION_MODE_LABELS).map(([value, label]) => (
              <SelectItem key={value} hideIndicator value={value}>
                {m(label)}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      }
    />
  );
}
