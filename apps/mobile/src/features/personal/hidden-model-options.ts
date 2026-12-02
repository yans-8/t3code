import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";

import type { Preferences } from "../../persistence/mobile-preferences";
import { mobilePreferencesAtom } from "../../state/preferences";

export type HiddenModelOptions = {
  readonly hideUltracode: boolean;
  readonly hideUltrafast: boolean;
};

/** Ultracode and Ultrafast are hidden by default on this phone; Settings → Personal shows them. */
export function hiddenModelOptions(preferences: Preferences | null): HiddenModelOptions {
  return {
    hideUltracode: preferences?.hideUltracode !== false,
    hideUltrafast: preferences?.hideUltrafast !== false,
  };
}

export function useHiddenModelOptions(): HiddenModelOptions {
  const preferences = useAtomValue(mobilePreferencesAtom);
  return hiddenModelOptions(AsyncResult.isSuccess(preferences) ? preferences.value : null);
}
