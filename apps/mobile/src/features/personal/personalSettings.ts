import { useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { ServerConfig } from "@t3tools/contracts";
import type { EnvironmentId, ThreadMenuLayout } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { msg } from "gt-react-native";

import { m } from "../../i18n/messages";
import { appAtomRegistry } from "../../state/atom-registry";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { environmentServerConfigsAtom, serverEnvironment } from "../../state/server";
import { workspaceConnections } from "../../state/workspace";

const EMPTY_LAYOUT: ThreadMenuLayout = { order: [], hidden: [] };

/** Yan's client settings this phone keeps, with the desktop defaults until one is saved. */
export interface PersonalClientSettings {
  readonly threadMenuLayout: ThreadMenuLayout;
  readonly dayStartHour: number;
  readonly copiedFromDesktopAt: string | null;
}

export function usePersonalClientSettings(): PersonalClientSettings {
  const preferences = useAtomValue(mobilePreferencesAtom);
  const saved = AsyncResult.isSuccess(preferences) ? preferences.value : undefined;
  return {
    threadMenuLayout: saved?.threadMenuLayout ?? EMPTY_LAYOUT,
    dayStartHour: saved?.dayStartHour ?? 0,
    copiedFromDesktopAt: saved?.hostClientSettingsCopiedAt ?? null,
  };
}

export function savePersonalClientSettings(
  patch: Partial<Pick<PersonalClientSettings, "threadMenuLayout" | "dayStartHour">>,
): Promise<unknown> {
  return runAtomCommand(appAtomRegistry, saveMobilePreferences, patch, { reportFailure: false });
}

/** Connected environments with their server config, in connection order. */
export function readConnectedServerConfigs(): ReadonlyArray<{
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly config: ServerConfig;
}> {
  const configs = appAtomRegistry.get(environmentServerConfigsAtom);
  return appAtomRegistry.get(workspaceConnections.environmentsAtom).flatMap((environment) => {
    const config = configs.get(environment.environmentId);
    return environment.connectionState === "connected" && config !== undefined
      ? [
          {
            environmentId: environment.environmentId,
            label: environment.environmentLabel,
            config,
          },
        ]
      : [];
  });
}

/** The first connected environment that can hand over the desktop app's client settings. */
function readHostSettingsEnvironment(): EnvironmentId | null {
  return (
    readConnectedServerConfigs().find(
      (entry) => entry.config.environment.capabilities.hostClientSettings === true,
    )?.environmentId ?? null
  );
}

export type DesktopSettingsCopy = "copied" | "none" | "unavailable";

/**
 * Copies the menu order and day start from the desktop app's client settings on the host. One
 * RPC that reads a local file there; nothing runs in the background.
 */
export async function copyDesktopClientSettings(): Promise<DesktopSettingsCopy> {
  const environmentId = readHostSettingsEnvironment();
  if (environmentId === null) return "unavailable";
  const result = await runAtomCommand(
    appAtomRegistry,
    serverEnvironment.getHostClientSettings,
    { environmentId, input: {} },
    { reportFailure: false },
  );
  if (result._tag !== "Success") {
    if (isAtomCommandInterrupted(result)) return "unavailable";
    throw new Error(
      thrownErrorMessage(squashAtomCommandFailure(result), m) ??
        m(msg("The desktop app's settings could not be read.")),
    );
  }
  const host = result.value;
  await runAtomCommand(
    appAtomRegistry,
    saveMobilePreferences,
    host === null
      ? { hostClientSettingsCopiedAt: new Date().toISOString() }
      : {
          threadMenuLayout: host.threadMenuLayout,
          dayStartHour: host.dayStartHour,
          hostClientSettingsCopiedAt: new Date().toISOString(),
        },
    { reportFailure: false },
  );
  return host === null ? "none" : "copied";
}

let copyStarted = false;

/**
 * A phone that never copied the desktop app's settings copies them once, as soon as a host that
 * offers them is connected. Watches the connection list until then; no timer.
 */
export function startDesktopClientSettingsCopy(): void {
  if (copyStarted) return;
  copyStarted = true;
  let stop: (() => void) | null = null;
  const attempt = () => {
    const preferences = appAtomRegistry.get(mobilePreferencesAtom);
    if (!AsyncResult.isSuccess(preferences)) return;
    if (preferences.value.hostClientSettingsCopiedAt !== undefined) {
      stop?.();
      stop = null;
      return;
    }
    if (readHostSettingsEnvironment() === null) return;
    stop?.();
    stop = null;
    void copyDesktopClientSettings().catch((error: unknown) => {
      console.warn("[personal] copying the desktop app's settings failed", error);
    });
  };
  const unsubscribers = [
    appAtomRegistry.subscribe(environmentServerConfigsAtom, attempt),
    appAtomRegistry.subscribe(mobilePreferencesAtom, attempt),
  ];
  stop = () => {
    for (const unsubscribe of unsubscribers) unsubscribe();
  };
  attempt();
}
