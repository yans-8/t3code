import { useAtomValue } from "@effect/atom-react";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { ServerConfig } from "@t3tools/contracts";
import type { EnvironmentId, ThreadMenuLayout } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";

import { appAtomRegistry } from "../../state/atom-registry";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { environmentServerConfigsAtom } from "../../state/server";
import { workspaceConnections } from "../../state/workspace";
import {
  personalClientSettingsAtom,
  refreshHostClientSettings,
  type HostClientSettingsCopy,
} from "./host-client-settings";

/**
 * The menu order and day start this phone uses: a value edited on the phone, else the desktop
 * app's, copied by the one host settings import (`host-client-settings.ts`).
 */
export interface PersonalClientSettings {
  readonly threadMenuLayout: ThreadMenuLayout;
  readonly dayStartHour: number;
  readonly copiedFromDesktopAt: string | null;
}

export function usePersonalClientSettings(): PersonalClientSettings {
  const preferences = useAtomValue(mobilePreferencesAtom);
  const host = useAtomValue(personalClientSettingsAtom);
  const saved = AsyncResult.isSuccess(preferences) ? preferences.value : undefined;
  return {
    threadMenuLayout: saved?.threadMenuLayout ?? host.threadMenuLayout,
    dayStartHour: saved?.dayStartHour ?? host.dayStartHour,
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

/**
 * Copies the desktop app's settings again and makes its menu order and day start this phone's,
 * replacing any edits made here.
 */
export async function copyDesktopClientSettings(): Promise<HostClientSettingsCopy> {
  const outcome = await refreshHostClientSettings();
  if (outcome !== "copied") return outcome;
  const host = appAtomRegistry.get(personalClientSettingsAtom);
  await savePersonalClientSettings({
    threadMenuLayout: host.threadMenuLayout,
    dayStartHour: host.dayStartHour,
  });
  return outcome;
}
