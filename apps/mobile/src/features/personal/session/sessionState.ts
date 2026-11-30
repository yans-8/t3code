import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, ScopedThreadRef, ThreadId } from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";

import { appAtomRegistry } from "../../../state/atom-registry";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../../state/preferences";

type CoordinatorOverride =
  | { readonly set: false }
  | { readonly set: true; readonly value: ScopedThreadRef | null };

const sessionCoordinatorOverrideAtom = Atom.make<CoordinatorOverride>({ set: false }).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile:session:coordinator-override"),
);

/**
 * The coordinator of the session the Session tab shows, or null for the session list.
 * Hydrates from persisted mobile preferences on cold launch until explicitly changed.
 */
export const sessionCoordinatorAtom = Atom.make((get): ScopedThreadRef | null => {
  const override = get(sessionCoordinatorOverrideAtom);
  if (override.set) return override.value;
  const preferences = get(mobilePreferencesAtom);
  if (!AsyncResult.isSuccess(preferences)) return null;
  const saved = preferences.value.activeSessionCoordinator;
  if (!saved) return null;
  return scopeThreadRef(saved.environmentId as EnvironmentId, saved.threadId as ThreadId);
}).pipe(Atom.keepAlive, Atom.withLabel("mobile:session:coordinator"));

export function useSessionCoordinator(): ScopedThreadRef | null {
  return useAtomValue(sessionCoordinatorAtom);
}

/** Shows `coordinator` as a session in the Session tab and persists it across restarts. */
export function setSessionCoordinator(coordinator: ScopedThreadRef | null): void {
  appAtomRegistry.set(sessionCoordinatorOverrideAtom, { set: true, value: coordinator });
  void runAtomCommand(
    appAtomRegistry,
    saveMobilePreferences,
    {
      activeSessionCoordinator:
        coordinator === null
          ? null
          : {
              environmentId: String(coordinator.environmentId),
              threadId: String(coordinator.threadId),
            },
    },
    { reportFailure: false },
  );
}
