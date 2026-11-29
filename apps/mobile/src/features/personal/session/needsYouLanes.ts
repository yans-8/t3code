import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { ScopedThreadRef } from "@t3tools/contracts";

/**
 * The "Everything that needs me" lanes, oldest wait first. This is the merge seam for the shared
 * needs-you queue (client-runtime/personal, from the native Needs you work): replace the body
 * of this function with that queue. Until then it is a stub that takes only threads waiting on
 * an approval or an answer, without snoozes, plans, guest messages or stuck runs.
 */
export function listNeedsYouLaneShells(
  shells: ReadonlyArray<EnvironmentThreadShell>,
  exclude: ScopedThreadRef,
): EnvironmentThreadShell[] {
  return shells
    .filter(
      (shell) =>
        shell.archivedAt === null &&
        shell.deletedAt === null &&
        shell.settledOverride !== "settled" &&
        (shell.hasPendingApprovals || shell.hasPendingUserInput) &&
        !(shell.environmentId === exclude.environmentId && shell.id === exclude.threadId),
    )
    .sort((left, right) => left.updatedAt.localeCompare(right.updatedAt));
}
