import { useAtomValue } from "@effect/atom-react";

import { appAtomRegistry } from "../../../state/atom-registry";
import { personalClientSettingsAtom } from "../../personal/host-client-settings";
import type { PersonalClientSettings } from "../../personal/host-client-settings.logic";

/**
 * The thread features the Mac app's settings switch on: quick replies, auto-continue, the reading
 * speed and the new-thread suggestion. They come from the one host settings import
 * (`features/personal/host-client-settings.ts`), with the desktop defaults until it lands.
 */
export type PersonalThreadSettings = Pick<
  PersonalClientSettings,
  | "quickRepliesEnabled"
  | "quickRepliesFallback"
  | "autoContinueEnabled"
  | "voiceReadingSpeed"
  | "contextContinueSuggestionPercent"
>;

function pick(settings: PersonalClientSettings): PersonalThreadSettings {
  return {
    quickRepliesEnabled: settings.quickRepliesEnabled,
    quickRepliesFallback: settings.quickRepliesFallback,
    autoContinueEnabled: settings.autoContinueEnabled,
    voiceReadingSpeed: settings.voiceReadingSpeed,
    contextContinueSuggestionPercent: settings.contextContinueSuggestionPercent,
  };
}

/** The settings as copied, for code outside React. */
export function readPersonalThreadSettings(): PersonalThreadSettings {
  return pick(appAtomRegistry.get(personalClientSettingsAtom));
}

export function usePersonalThreadSettings(): PersonalThreadSettings {
  return pick(useAtomValue(personalClientSettingsAtom));
}
