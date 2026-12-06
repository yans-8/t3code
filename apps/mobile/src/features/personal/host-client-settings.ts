import { useAtomValue } from "@effect/atom-react";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import { AppState } from "react-native";

import { appAtomRegistry } from "../../state/atom-registry";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { connectedEnvironmentIdsAtom } from "../../state/presentation";
import { environmentServerConfigsAtom, serverEnvironment } from "../../state/server";
import { workspaceConnections } from "../../state/workspace";
import {
  nextUntriedHostCandidate,
  hostClientSettingsCopyPatch,
  resolvePersonalClientSettings,
  shouldResyncHostSettings,
  type HostClientSettingsCopy,
  type PersonalClientSettings,
} from "./host-client-settings.logic";

export type { HostClientSettingsCopy };

/** The personal settings this device uses: phone-local overrides over the synced desktop values. */
export const personalClientSettingsAtom = Atom.make((get): PersonalClientSettings => {
  const preferences = get(mobilePreferencesAtom);
  const saved = AsyncResult.isSuccess(preferences) ? preferences.value : undefined;
  return resolvePersonalClientSettings(saved?.hostClientSettings, {
    voiceReadingSpeed: saved?.voiceReadingSpeed,
    quickRepliesEnabled: saved?.quickRepliesEnabled,
    autoContinueEnabled: saved?.autoContinueEnabled,
    nextNeedsYouAutoAdvance: saved?.nextNeedsYouAutoAdvance,
    readAloudButton: saved?.readAloudButton,
    liveVoicePace: saved?.liveVoicePace,
  });
}).pipe(Atom.keepAlive, Atom.withLabel("mobile:personal-client-settings"));

export function usePersonalClientSetting<K extends keyof PersonalClientSettings>(
  key: K,
): PersonalClientSettings[K] {
  return useAtomValue(personalClientSettingsAtom, (settings) => settings[key]);
}

export function readPersonalClientSettings(): PersonalClientSettings {
  return appAtomRegistry.get(personalClientSettingsAtom);
}

function capableConnectedHosts(): ReadonlyArray<EnvironmentId> {
  const configs = appAtomRegistry.get(environmentServerConfigsAtom);
  const hosts: EnvironmentId[] = [];
  for (const environmentId of appAtomRegistry.get(connectedEnvironmentIdsAtom)) {
    if (configs.get(environmentId)?.environment.capabilities.hostClientSettings === true) {
      hosts.push(environmentId);
    }
  }
  return hosts;
}

function labelForEnvironment(environmentId: EnvironmentId): string | undefined {
  const label = appAtomRegistry
    .get(workspaceConnections.environmentsAtom)
    .find((environment) => environment.environmentId === environmentId)
    ?.environmentLabel.trim();
  return label !== undefined && label.length > 0 ? label : undefined;
}

/** One read of the host's saved client settings, stored on this device. */
async function copyHostClientSettings(
  environmentId: EnvironmentId,
  replaceMenuAndDayStart = false,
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
  const label = labelForEnvironment(environmentId);
  const saved = await runAtomCommand(
    appAtomRegistry,
    saveMobilePreferences,
    hostClientSettingsCopyPatch(
      result.value,
      label,
      new Date().toISOString(),
      replaceMenuAndDayStart,
    ),
    { reportFailure: false },
  );
  return saved._tag === "Success" ? "copied" : "write-failed";
}

/** Copies desktop settings now, trying each connected host until one has saved settings. */
export async function copyDesktopClientSettings(): Promise<HostClientSettingsCopy> {
  const hosts = capableConnectedHosts();
  if (hosts.length === 0) return "unavailable";
  let sawNone = false;
  for (const environmentId of hosts) {
    const outcome = await copyHostClientSettings(environmentId, true);
    if (outcome === "copied" || outcome === "write-failed") return outcome;
    if (outcome === "none") sawNone = true;
  }
  return sawNone ? "none" : "unavailable";
}

/**
 * Copies the desktop app's personal client settings from connected hosts. A Mac with no saved
 * settings ("none") never blocks another Mac; transient failures retry on reconnect; and
 * foregrounding after >1h re-checks for desktop updates.
 */
export function installHostClientSettingsImport(): () => void {
  let state: "waiting" | "importing" | "done" = "waiting";
  let disposed = false;
  let lastCopiedAtMs: number | null = null;
  const tried = new Set<EnvironmentId>();
  const unsubscribers: Array<() => void> = [];

  const attempt = () => {
    if (disposed || state !== "waiting") return;
    const environmentId = nextUntriedHostCandidate(capableConnectedHosts(), tried);
    if (environmentId === null) return;
    tried.add(environmentId);
    state = "importing";
    void copyHostClientSettings(environmentId)
      .catch((error: unknown) => {
        console.warn("[personal] copying the desktop app's client settings failed", error);
        return "unavailable" as const;
      })
      .then((outcome) => {
        if (disposed || state !== "importing") return;
        if (outcome === "copied") {
          state = "done";
          lastCopiedAtMs = Date.now();
          return;
        }
        state = "waiting";
        if (outcome !== "write-failed") attempt();
      });
  };

  unsubscribers.push(
    appAtomRegistry.subscribe(connectedEnvironmentIdsAtom, (connected) => {
      for (const id of tried) {
        if (!connected.includes(id)) tried.delete(id);
      }
      attempt();
    }),
    appAtomRegistry.subscribe(environmentServerConfigsAtom, attempt),
  );
  const appStateSub = AppState.addEventListener("change", (nextState) => {
    if (nextState !== "active" || disposed) return;
    if (state === "done" && shouldResyncHostSettings(lastCopiedAtMs, Date.now())) {
      state = "waiting";
      tried.clear();
      attempt();
    } else if (state === "waiting") {
      tried.clear();
      attempt();
    }
  });
  unsubscribers.push(() => appStateSub.remove());

  attempt();
  return () => {
    disposed = true;
    state = "done";
    for (const unsubscribe of unsubscribers.splice(0)) unsubscribe();
  };
}
