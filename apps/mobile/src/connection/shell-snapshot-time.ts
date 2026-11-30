import type { EnvironmentId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import { appAtomRegistry } from "../state/atom-registry";

export const shellSnapshotTimeAtom = Atom.family((_id: EnvironmentId) =>
  Atom.make<number | null>(null).pipe(Atom.keepAlive),
);

export function rememberShellSnapshotTime(id: EnvironmentId, timestamp: number | undefined) {
  if (timestamp === undefined) return;
  const atom = shellSnapshotTimeAtom(id);
  if ((appAtomRegistry.get(atom) ?? 0) < timestamp) appAtomRegistry.set(atom, timestamp);
}
