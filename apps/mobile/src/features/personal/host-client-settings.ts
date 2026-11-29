import { useAtomValue } from "@effect/atom-react";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";

import { appAtomRegistry } from "../../state/atom-registry";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { connectedEnvironmentIdsAtom } from "../../state/presentation";
import { environmentServerConfigsAtom, serverEnvironment } from "../../state/server";
import {
  pickPersonalHostClientSettings,
  resolvePersonalClientSettings,
  type PersonalClientSettings,
} from "./host-client-settings.logic";

/** The desktop app's personal settings as this device last copied them, over the defaults. */
export const personalClientSettingsAtom = Atom.make((get): PersonalClientSettings => {
  const preferences = get(mobilePreferencesAtom);
  return resolvePersonalClientSettings(
    AsyncResult.isSuccess(preferences) ? preferences.value.hostClientSettings : undefined,
  );
}).pipe(Atom.keepAlive, Atom.withLabel("mobile:personal-client-settings"));

export function usePersonalClientSetting<K extends keyof PersonalClientSettings>(
  key: K,
): PersonalClientSettings[K] {
  return useAtomValue(personalClientSettingsAtom, (settings) => settings[key]);
}

export function readPersonalClientSettings(): PersonalClientSettings {
  return appAtomRegistry.get(personalClientSettingsAtom);
}

function hostEnvironment(): EnvironmentId | null {
  const configs = appAtomRegistry.get(environmentServerConfigsAtom);
  for (const environmentId of appAtomRegistry.get(connectedEnvironmentIdsAtom)) {
    if (configs.get(environmentId)?.environment.capabilities.hostClientSettings === true) {
      return environmentId;
    }
  }
  return null;
}

async function importFrom(environmentId: EnvironmentId): Promise<boolean> {
  return (await copyHostClientSettings(environmentId)) !== "unavailable";
}

export type HostClientSettingsCopy = "copied" | "none" | "unavailable";

/** One read of the host's saved client settings, stored on this device. */
async function copyHostClientSettings(
  environmentId: EnvironmentId,
): Promise<HostClientSettingsCopy> {
  const result = await runAtomCommand(
    appAtomRegistry,
    serverEnvironment.getHostClientSettings,
    { environmentId, input: {} },
    { reportFailure: false },
  );
  if (result._tag !== "Success") return "unavailable";
  // The desktop app never saved settings there: keep what this device has.
  if (result.value === null) return "none";
  const saved = await runAtomCommand(
    appAtomRegistry,
    saveMobilePreferences,
    {
      hostClientSettings: pickPersonalHostClientSettings(result.value),
      hostClientSettingsCopiedAt: new Date().toISOString(),
    },
    { reportFailure: false },
  );
  return saved._tag === "Success" ? "copied" : "unavailable";
}

/** Copies the host's settings again now, for the Copy from the desktop app button. */
export function refreshHostClientSettings(): Promise<HostClientSettingsCopy> {
  const environmentId = hostEnvironment();
  return environmentId === null
    ? Promise.resolve("unavailable")
    : copyHostClientSettings(environmentId);
}

/**
 * Copies the desktop app's personal client settings (Next, stuck minutes, menu layout, quick
 * replies, read speed, ...) once per app launch, from the first connected host that serves them.
 * The phone has no editor for these, so the Mac stays their source; one read per launch.
 */
export function installHostClientSettingsImport(): () => void {
  let state: "waiting" | "importing" | "done" = "waiting";
  const tried = new Set<EnvironmentId>();
  const unsubscribers: Array<() => void> = [];
  const stop = () => {
    for (const unsubscribe of unsubscribers.splice(0)) unsubscribe();
  };
  const attempt = () => {
    if (state !== "waiting") return;
    const environmentId = hostEnvironment();
    if (environmentId === null || tried.has(environmentId)) return;
    tried.add(environmentId);
    state = "importing";
    void importFrom(environmentId)
      .catch((error: unknown) => {
        console.warn("[personal] copying the desktop app's client settings failed", error);
        return false;
      })
      .then((imported) => {
        if (state !== "importing") return;
        state = imported ? "done" : "waiting";
        if (imported) stop();
      });
  };
  unsubscribers.push(
    appAtomRegistry.subscribe(connectedEnvironmentIdsAtom, attempt),
    appAtomRegistry.subscribe(environmentServerConfigsAtom, attempt),
  );
  attempt();
  return () => {
    state = "done";
    stop();
  };
}
