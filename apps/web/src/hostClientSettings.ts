import type { EnvironmentId } from "@t3tools/contracts";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { msg } from "gt-react";

import { readBrowserClientSettings } from "./clientPersistenceStorage";
import { toastManager } from "./components/ui/toast";
import { isElectron } from "./env";
import { ensureClientSettingsHydrated, persistClientSettingsUpdate } from "./hooks/useSettings";
import { mergeHostClientSettings } from "./hostClientSettings.logic";
import { m } from "./i18n/messages";
import { appAtomRegistry } from "./rpc/atomRegistry";
import { readEnvironment, readPrimaryEnvironmentId } from "./state/environments";
import { primaryEnvironmentIdAtom } from "./state/primaryEnvironment";
import { environmentPresentations } from "./state/presentation";
import { serverEnvironment } from "./state/server";

/** The environment serving this browser, when it can hand over the desktop app's settings. */
export function readHostClientSettingsEnvironment(): EnvironmentId | null {
  if (isElectron) return null;
  const environmentId = readPrimaryEnvironmentId();
  if (environmentId === null) return null;
  const environment = readEnvironment(environmentId);
  return environment?.connection.phase === "connected" &&
    environment.serverConfig?.environment.capabilities.hostClientSettings === true
    ? environmentId
    : null;
}

export type HostClientSettingsImport = "imported" | "none" | "skipped";

/**
 * Copies the desktop app's client settings on the serving host into this browser, keeping this
 * device's own (touch mode, microphones, voices, shortcuts). `onlyIfUnwritten` leaves a browser
 * that has saved its own settings meanwhile alone.
 */
export async function importHostClientSettings(
  environmentId: EnvironmentId,
  options: { readonly onlyIfUnwritten: boolean },
): Promise<HostClientSettingsImport> {
  const result = await runAtomCommand(
    appAtomRegistry,
    serverEnvironment.getHostClientSettings,
    { environmentId, input: {} },
    { reportFailure: false },
  );
  if (result._tag !== "Success") {
    if (isAtomCommandInterrupted(result)) return "skipped";
    throw new Error(
      thrownErrorMessage(squashAtomCommandFailure(result), m) ??
        m(msg("The desktop app's settings could not be read.")),
    );
  }
  const host = result.value;
  if (host === null) return "none";
  await ensureClientSettingsHydrated();
  if (options.onlyIfUnwritten && readBrowserClientSettings() !== null) return "skipped";
  await persistClientSettingsUpdate((current) => mergeHostClientSettings(current, host));
  toastManager.add({ type: "success", title: m(msg("Using your desktop app's settings")) });
  return "imported";
}

/**
 * A browser that never saved client settings (a phone opening the Mac's served app for the
 * first time) starts from the desktop app's, once, as soon as the serving host is connected.
 */
export function startHostClientSettingsImport(): void {
  if (isElectron || readBrowserClientSettings() !== null) return;
  let done = false;
  const unsubscribers: Array<() => void> = [];
  const attempt = () => {
    if (done) return;
    const environmentId = readHostClientSettingsEnvironment();
    if (environmentId === null) return;
    done = true;
    for (const unsubscribe of unsubscribers.splice(0)) unsubscribe();
    void importHostClientSettings(environmentId, { onlyIfUnwritten: true }).catch((error) => {
      console.warn("[CLIENT_SETTINGS] copying the desktop app's settings failed", error);
    });
  };
  unsubscribers.push(
    appAtomRegistry.subscribe(primaryEnvironmentIdAtom, attempt),
    appAtomRegistry.subscribe(environmentPresentations.presentationsAtom, attempt),
  );
  attempt();
}
