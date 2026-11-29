import { useAtomValue } from "@effect/atom-react";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import { appAtomRegistry } from "../../../state/atom-registry";

/** The coordinator of the session the Session tab shows, or null for the session list. */
const sessionCoordinatorAtom = Atom.make<ScopedThreadRef | null>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile:session:coordinator"),
);

export function useSessionCoordinator(): ScopedThreadRef | null {
  return useAtomValue(sessionCoordinatorAtom);
}

/** Shows `coordinator` as a session in the Session tab; null goes back to the session list. */
export function setSessionCoordinator(coordinator: ScopedThreadRef | null): void {
  appAtomRegistry.set(sessionCoordinatorAtom, coordinator);
}
