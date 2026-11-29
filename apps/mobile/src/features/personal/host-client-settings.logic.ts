import {
  ClientSettingsSchema,
  type ClientSettings,
  DEFAULT_CLIENT_SETTINGS,
} from "@t3tools/contracts/settings";
import * as Schema from "effect/Schema";

/**
 * The desktop app's client settings the native personal features follow. Device-local settings
 * (microphones, voices, shortcuts, touch mode) are left out, as the web import leaves them out.
 */
export const PERSONAL_HOST_CLIENT_SETTING_KEYS = [
  "nextNeedsYouAutoAdvance",
  "showNextNeedsYouButton",
  "stuckThreadMinutes",
  "threadMenuLayout",
  "quickRepliesEnabled",
  "quickRepliesFallback",
  "autoContinueEnabled",
  "readAloudButton",
  "voiceReadingSpeed",
  "contextContinueSuggestionPercent",
  "chatJumpAcceleration",
  "dayStartHour",
  "endOfDayReminderTime",
  "sessionLaneSource",
  "sessionModeStartPrompt",
] as const satisfies ReadonlyArray<keyof ClientSettings>;

export type PersonalHostClientSettingKey = (typeof PERSONAL_HOST_CLIENT_SETTING_KEYS)[number];
export type PersonalClientSettings = Pick<ClientSettings, PersonalHostClientSettingKey>;

/** The personal keys of the host's settings, ready to store on this device. */
export function pickPersonalHostClientSettings(
  host: ClientSettings,
): Readonly<Record<string, unknown>> {
  return Object.fromEntries(PERSONAL_HOST_CLIENT_SETTING_KEYS.map((key) => [key, host[key]]));
}

const decodeClientSettings = Schema.decodeUnknownOption(ClientSettingsSchema);

/**
 * The stored host values over the defaults. Each key is decoded on its own, so one value a newer
 * desktop app wrote in a shape this build does not know falls back alone.
 */
export function resolvePersonalClientSettings(
  stored: Readonly<Record<string, unknown>> | undefined,
): PersonalClientSettings {
  const resolved: Record<string, unknown> = {};
  for (const key of PERSONAL_HOST_CLIENT_SETTING_KEYS) {
    const fallback = DEFAULT_CLIENT_SETTINGS[key];
    const raw = stored?.[key];
    if (raw === undefined) {
      resolved[key] = fallback;
      continue;
    }
    const decoded = decodeClientSettings({ [key]: raw });
    resolved[key] = decoded._tag === "Some" ? decoded.value[key] : fallback;
  }
  return resolved as PersonalClientSettings;
}
