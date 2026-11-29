import { useAtomValue } from "@effect/atom-react";

import { appAtomRegistry } from "../../../state/atom-registry";
import { personalClientSettingsAtom } from "../../personal/host-client-settings";
import type { PersonalClientSettings } from "../../personal/host-client-settings.logic";

/**
 * The thread features driven by personal settings: quick replies, auto-continue, reading speed,
 * read-aloud button, next-needs-you auto-advance, and the new-thread suggestion. Phone-local
 * overrides layer on top of the synced desktop settings.
 */
export type PersonalThreadSettings = Pick<
  PersonalClientSettings,
  | "quickRepliesEnabled"
  | "quickRepliesFallback"
  | "autoContinueEnabled"
  | "voiceReadingSpeed"
  | "readAloudButton"
  | "nextNeedsYouAutoAdvance"
  | "contextContinueSuggestionPercent"
>;

function pick(settings: PersonalClientSettings): PersonalThreadSettings {
  return {
    quickRepliesEnabled: settings.quickRepliesEnabled,
    quickRepliesFallback: settings.quickRepliesFallback,
    autoContinueEnabled: settings.autoContinueEnabled,
    voiceReadingSpeed: settings.voiceReadingSpeed,
    readAloudButton: settings.readAloudButton,
    nextNeedsYouAutoAdvance: settings.nextNeedsYouAutoAdvance,
    contextContinueSuggestionPercent: settings.contextContinueSuggestionPercent,
  };
}

/** The effective settings (phone overrides over synced desktop values), for code outside React. */
export function readPersonalThreadSettings(): PersonalThreadSettings {
  return pick(appAtomRegistry.get(personalClientSettingsAtom));
}

export function usePersonalThreadSettings(): PersonalThreadSettings {
  return pick(useAtomValue(personalClientSettingsAtom));
}
