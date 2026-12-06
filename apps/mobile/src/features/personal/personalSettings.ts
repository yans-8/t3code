import { useAtomValue } from "@effect/atom-react";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { ServerConfig } from "@t3tools/contracts";
import type { EnvironmentId, ThreadMenuLayout, VoiceLivePace } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";

import { appAtomRegistry } from "../../state/atom-registry";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { environmentServerConfigsAtom } from "../../state/server";
import { workspaceConnections } from "../../state/workspace";
import { personalClientSettingsAtom } from "./host-client-settings";

/**
 * The personal settings this phone uses: phone-local edits over the synced desktop values.
 */
export interface PersonalClientSettings {
  readonly threadMenuLayout: ThreadMenuLayout;
  readonly voiceReadingSpeed: number;
  readonly quickRepliesEnabled: boolean;
  readonly autoContinueEnabled: boolean;
  readonly nextNeedsYouAutoAdvance: boolean;
  readonly readAloudButton: boolean;
  readonly liveVoicePace: VoiceLivePace;
  readonly copiedFromDesktopAt: string | null;
  readonly copiedFromDesktopLabel: string | null;
}

export function usePersonalClientSettings(): PersonalClientSettings {
  const preferences = useAtomValue(mobilePreferencesAtom);
  const effective = useAtomValue(personalClientSettingsAtom);
  const saved = AsyncResult.isSuccess(preferences) ? preferences.value : undefined;
  return {
    threadMenuLayout: saved?.threadMenuLayout ?? effective.threadMenuLayout,
    voiceReadingSpeed: effective.voiceReadingSpeed,
    quickRepliesEnabled: effective.quickRepliesEnabled,
    autoContinueEnabled: effective.autoContinueEnabled,
    nextNeedsYouAutoAdvance: effective.nextNeedsYouAutoAdvance,
    readAloudButton: effective.readAloudButton,
    liveVoicePace: effective.liveVoicePace,
    copiedFromDesktopAt: saved?.hostClientSettingsCopiedAt ?? null,
    copiedFromDesktopLabel: saved?.hostClientSettingsCopiedFrom ?? null,
  };
}

export function savePersonalClientSettings(
  patch: Partial<
    Pick<
      PersonalClientSettings,
      | "threadMenuLayout"
      | "voiceReadingSpeed"
      | "quickRepliesEnabled"
      | "autoContinueEnabled"
      | "nextNeedsYouAutoAdvance"
      | "readAloudButton"
      | "liveVoicePace"
    >
  >,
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

export { copyDesktopClientSettings } from "./host-client-settings";
