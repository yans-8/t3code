import type { NeedsYouEntry } from "@t3tools/client-runtime/personal/needs-you";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { ScopedThreadRef } from "@t3tools/contracts";

/**
 * The "Everything that needs me" lanes: the shared Needs you queue (oldest wait first, stuck
 * threads included), as thread shells, without the coordinator itself.
 */
export function listNeedsYouLaneShells(
  shells: ReadonlyArray<EnvironmentThreadShell>,
  exclude: ScopedThreadRef,
  queue: ReadonlyArray<NeedsYouEntry>,
): EnvironmentThreadShell[] {
  const byRef = new Map(shells.map((shell) => [`${shell.environmentId}\u0000${shell.id}`, shell]));
  return queue.flatMap((entry) => {
    if (
      entry.ref.environmentId === exclude.environmentId &&
      entry.ref.threadId === exclude.threadId
    ) {
      return [];
    }
    const shell = byRef.get(`${entry.ref.environmentId}\u0000${entry.ref.threadId}`);
    return shell === undefined ? [] : [shell];
  });
}
