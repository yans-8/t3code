import type { ClientSettings } from "@t3tools/contracts/settings";

/**
 * Client settings that belong to the device rather than the person: its layout mode, its
 * microphones and voices, global shortcuts and the desktop app's own browser profiles. Copying
 * the desktop app's settings to a phone keeps the phone's values for these.
 */
export const DEVICE_LOCAL_CLIENT_SETTING_KEYS = [
  "touchMode",
  "voiceMicrophone",
  "voiceMicrophones",
  "voiceReplyVoice",
  "voiceShortcutMode",
  "quickCaptureShortcut",
  "snapShotShortcut",
  "browserProfiles",
  "browserDefaultProfileId",
] as const satisfies ReadonlyArray<keyof ClientSettings>;

type DeviceLocalKey = (typeof DEVICE_LOCAL_CLIENT_SETTING_KEYS)[number];

/** The desktop app's settings over this device's, except the ones that belong to this device. */
export function mergeHostClientSettings(
  local: ClientSettings,
  host: ClientSettings,
): ClientSettings {
  const deviceLocal = Object.fromEntries(
    DEVICE_LOCAL_CLIENT_SETTING_KEYS.map((key) => [key, local[key]]),
  ) as Pick<ClientSettings, DeviceLocalKey>;
  return { ...local, ...host, ...deviceLocal };
}
