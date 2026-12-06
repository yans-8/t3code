import type { ThreadMenuSlot } from "@t3tools/client-runtime/personal/thread-menu-layout";
import {
  ClientSettingsSchema,
  type ClientSettings,
  DEFAULT_CLIENT_SETTINGS,
} from "@t3tools/contracts/settings";
import type { VoiceLivePace } from "@t3tools/contracts";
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
  "liveVoicePace",
  "contextContinueSuggestionPercent",
  "chatJumpAcceleration",
  "replyScroll",
  "dayStartHour",
  "endOfDayReminderTime",
  "sessionLaneSource",
  "sessionModeStartPrompt",
] as const satisfies ReadonlyArray<keyof ClientSettings>;

export type PersonalHostClientSettingKey = (typeof PERSONAL_HOST_CLIENT_SETTING_KEYS)[number];
export type PersonalClientSettings = Pick<ClientSettings, PersonalHostClientSettingKey>;

export interface PhoneLocalPersonalOverrides {
  readonly voiceReadingSpeed?: number | undefined;
  readonly quickRepliesEnabled?: boolean | undefined;
  readonly autoContinueEnabled?: boolean | undefined;
  readonly nextNeedsYouAutoAdvance?: boolean | undefined;
  readonly readAloudButton?: boolean | undefined;
  readonly liveVoicePace?: VoiceLivePace | undefined;
}

export type HostClientSettingsCopy = "copied" | "none" | "unavailable" | "write-failed";

export function hostClientSettingsCopyPatch(
  host: ClientSettings,
  label: string | undefined,
  copiedAt: string,
  replaceMenuAndDayStart: boolean,
) {
  return {
    hostClientSettings: pickPersonalHostClientSettings(host),
    hostClientSettingsCopiedAt: copiedAt,
    hostClientSettingsCopiedFrom: label ?? "",
    ...(replaceMenuAndDayStart
      ? { threadMenuLayout: host.threadMenuLayout, dayStartHour: host.dayStartHour }
      : {}),
  };
}

/** Re-check desktop client settings when foregrounding after an hour. */
export const HOST_SETTINGS_RESYNC_INTERVAL_MS = 60 * 60 * 1000;

/** The personal keys of the host's settings, ready to store on this device. */
export function pickPersonalHostClientSettings(
  host: ClientSettings,
): Readonly<Record<string, unknown>> {
  return Object.fromEntries(PERSONAL_HOST_CLIENT_SETTING_KEYS.map((key) => [key, host[key]]));
}

const decodeClientSettings = Schema.decodeUnknownOption(ClientSettingsSchema);

/**
 * The stored host values over the defaults, with optional phone-local overrides on top. Each key
 * is decoded on its own, so one unknown value falls back alone.
 */
export function resolvePersonalClientSettings(
  stored: Readonly<Record<string, unknown>> | undefined,
  overrides?: PhoneLocalPersonalOverrides,
): PersonalClientSettings {
  const resolved: Record<string, unknown> = {};
  for (const key of PERSONAL_HOST_CLIENT_SETTING_KEYS) {
    const fallback = DEFAULT_CLIENT_SETTINGS[key];
    const override =
      overrides !== undefined && key in overrides
        ? overrides[key as keyof PhoneLocalPersonalOverrides]
        : undefined;
    const raw = override !== undefined ? override : stored?.[key];
    if (raw === undefined) {
      resolved[key] = fallback;
      continue;
    }
    const decoded = decodeClientSettings({ [key]: raw });
    resolved[key] = decoded._tag === "Some" ? decoded.value[key] : fallback;
  }
  return resolved as PersonalClientSettings;
}

/** First connected host capable of serving settings that has not already been tried this pass. */
export function nextUntriedHostCandidate<T extends string>(
  candidates: ReadonlyArray<T>,
  tried: ReadonlySet<T>,
): T | null {
  for (const candidate of candidates) {
    if (!tried.has(candidate)) return candidate;
  }
  return null;
}

/** Whether enough time has elapsed since the last sync to check connected hosts on foreground. */
export function shouldResyncHostSettings(lastCopiedAtMs: number | null, nowMs: number): boolean {
  return lastCopiedAtMs !== null && nowMs - lastCopiedAtMs > HOST_SETTINGS_RESYNC_INTERVAL_MS;
}

/**
 * Merges a phone-reordered subset of thread menu slots back into the full order so desktop-only
 * slots keep their exact positions instead of being dropped.
 */
export function mergePhoneThreadMenuOrder(
  currentFullOrder: ReadonlyArray<ThreadMenuSlot>,
  nextPhoneOrder: ReadonlyArray<ThreadMenuSlot>,
  phoneSlots: ReadonlySet<string>,
): ThreadMenuSlot[] {
  let phoneIndex = 0;
  const merged: ThreadMenuSlot[] = [];
  for (const slot of currentFullOrder) {
    if (phoneSlots.has(slot)) {
      const replacement = nextPhoneOrder[phoneIndex];
      phoneIndex += 1;
      merged.push(replacement ?? slot);
    } else {
      merged.push(slot);
    }
  }
  while (phoneIndex < nextPhoneOrder.length) {
    const extra = nextPhoneOrder[phoneIndex];
    if (extra !== undefined && !merged.includes(extra)) merged.push(extra);
    phoneIndex += 1;
  }
  return merged;
}
