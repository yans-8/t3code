import { RegistryContext } from "@effect/atom-react";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, HostClientSettings, ServerConfig } from "@t3tools/contracts";
import { useContext, useEffect, useSyncExternalStore } from "react";

import { serverEnvironment } from "../../../state/server";

/**
 * The thread features the Mac app's settings switch on: quick replies, auto-continue, the reading
 * speed and the new-thread suggestion. The phone has no settings pages for them, so it reads the
 * desktop app's saved client settings from the host once per environment and app run, and uses
 * the same defaults as the desktop app when the host has none.
 */
export interface PersonalThreadSettings {
  readonly quickRepliesEnabled: boolean;
  readonly quickRepliesFallback: "none" | "classic";
  readonly autoContinueEnabled: boolean;
  readonly voiceReadingSpeed: number;
  readonly contextContinueSuggestionPercent: number;
}

const DEFAULTS: PersonalThreadSettings = {
  quickRepliesEnabled: false,
  quickRepliesFallback: "classic",
  autoContinueEnabled: false,
  voiceReadingSpeed: 1,
  contextContinueSuggestionPercent: 60,
};

function fromHost(host: HostClientSettings): PersonalThreadSettings {
  if (host === null) return DEFAULTS;
  return {
    quickRepliesEnabled: host.quickRepliesEnabled,
    quickRepliesFallback: host.quickRepliesFallback,
    autoContinueEnabled: host.autoContinueEnabled,
    voiceReadingSpeed: host.voiceReadingSpeed,
    contextContinueSuggestionPercent: host.contextContinueSuggestionPercent,
  };
}

const loaded = new Map<string, PersonalThreadSettings>();
const requested = new Set<string>();
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The settings already read for an environment, for code outside React. */
export function readPersonalThreadSettings(
  environmentId: EnvironmentId | string,
): PersonalThreadSettings {
  return loaded.get(environmentId) ?? DEFAULTS;
}

export function usePersonalThreadSettings(
  environmentId: EnvironmentId,
  serverConfig: ServerConfig | null,
): PersonalThreadSettings {
  const registry = useContext(RegistryContext);
  const supported = serverConfig?.environment.capabilities.hostClientSettings === true;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the host's saved settings once per environment and app run; no polling
  useEffect(() => {
    if (!supported || requested.has(environmentId)) return;
    // A failed read keeps the defaults and is tried again when a thread next opens.
    requested.add(environmentId);
    void runAtomCommand(
      registry,
      serverEnvironment.getHostClientSettings,
      { environmentId, input: {} },
      { label: "read host client settings", reportFailure: false, reportDefect: false },
    ).then((result) => {
      if (result._tag !== "Success") {
        requested.delete(environmentId);
        return;
      }
      loaded.set(environmentId, fromHost(result.value));
      for (const listener of listeners) listener();
    });
  }, [environmentId, registry, supported]);
  return useSyncExternalStore(subscribe, () => readPersonalThreadSettings(environmentId));
}
