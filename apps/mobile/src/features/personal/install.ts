import {
  openThreadTab,
  parseStoredThreadTabs,
} from "@t3tools/client-runtime/personal/open-thread-tabs";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { NavigationState } from "@react-navigation/native";
import { requireOptionalNativeModule } from "expo";
import { AppState } from "react-native";
import { installHapticAcknowledgment } from "../../lib/appHapticAcknowledgment";
import {
  acknowledgeAsync,
  installStrongPressHaptic,
  setHapticsEnabled,
} from "../../lib/appHaptics";
import { AsyncResult } from "effect/reactivity";

import { appAtomRegistry } from "../../state/atom-registry";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { installHostClientSettingsImport } from "./host-client-settings";
import {
  installNeedsYou,
  openThreadKeyFromState,
  recordNeedsYouNavigationState,
} from "./needs-you-state";
import { PERSONAL_SHELL } from "./personal-shell";

/** Starts the personal shell's services: the settings import, the stuck watch and Next. */
export function installPersonalServices(): () => void {
  if (!PERSONAL_SHELL) return () => {};
  const native = requireOptionalNativeModule<{
    setHapticsEnabled?: (enabled: boolean) => void;
    strongPressHaptic?: () => Promise<void>;
  }>("T3NativeControls");
  const disposeStrongPress = installStrongPressHaptic(
    native?.strongPressHaptic ? () => native.strongPressHaptic!() : undefined,
  );
  let appliedHaptics: boolean | undefined;
  const disposeHaptics = appAtomRegistry.subscribe(
    mobilePreferencesAtom,
    (result) => {
      if (!AsyncResult.isSuccess(result)) return;
      const enabled = result.value.hapticsEnabled !== false;
      if (appliedHaptics === enabled) return;
      appliedHaptics = enabled;
      setHapticsEnabled(enabled);
      native?.setHapticsEnabled?.(enabled);
    },
    { immediate: true },
  );
  const disposeAcknowledgment = installHapticAcknowledgment(() => {
    if (AppState.currentState === "active") void acknowledgeAsync();
  });
  const disposers = [
    installHostClientSettingsImport(),
    installNeedsYou(),
    disposeHaptics,
    disposeStrongPress,
    disposeAcknowledgment,
  ];
  return () => {
    for (const dispose of disposers) dispose();
  };
}

let lastOpenKey: string | null = null;

/** Wired to the navigation container: tells Next which thread is open and gives it a tab. */
export function recordPersonalNavigationState(state: NavigationState | undefined) {
  if (!PERSONAL_SHELL) return;
  recordNeedsYouNavigationState(state);
  const key = openThreadKeyFromState(state);
  if (key === lastOpenKey) return;
  lastOpenKey = key;
  if (key === null) return;
  const preferences = appAtomRegistry.get(mobilePreferencesAtom);
  const stored = AsyncResult.isSuccess(preferences) ? preferences.value.openThreadTabs : undefined;
  // A thread that already has a tab keeps its place, so nothing is written.
  if (parseStoredThreadTabs(stored).includes(key)) return;
  void runAtomCommand(
    appAtomRegistry,
    saveMobilePreferences,
    {
      transform: (current) => ({
        openThreadTabs: openThreadTab(parseStoredThreadTabs(current.openThreadTabs), key),
      }),
    },
    { reportFailure: false },
  );
}
