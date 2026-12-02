import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";

type AllClearThread = Pick<EnvironmentThreadShell, "archivedAt" | "latestRun" | "updatedAt">;

const ACTIVE_RUN_STATUSES: ReadonlySet<string> = new Set([
  "preparing",
  "queued",
  "starting",
  "running",
  "waiting",
]);

/** How many finished threads the all-clear screen offers to reopen. */
export const ALL_CLEAR_RECENT_LIMIT = 4;

function updatedAtMs(thread: Pick<EnvironmentThreadShell, "updatedAt">): number {
  const parsed = Date.parse(thread.updatedAt);
  return Number.isNaN(parsed) ? 0 : parsed;
}

/**
 * What the Needs you tab shows once nothing waits on the user: the threads still working, and the
 * ones that finished most recently, each newest first. Archived threads and threads that never ran
 * stay out. Callers pass the navigation shells, which already leave out subagents and side chats.
 */
export function deriveAllClearActivity<T extends AllClearThread>(
  threads: ReadonlyArray<T>,
  recentLimit: number = ALL_CLEAR_RECENT_LIMIT,
): { readonly working: ReadonlyArray<T>; readonly finished: ReadonlyArray<T> } {
  const candidates = threads
    .filter((thread) => thread.archivedAt === null && thread.latestRun !== null)
    .sort((a, b) => updatedAtMs(b) - updatedAtMs(a));
  const isWorking = (thread: T) =>
    thread.latestRun !== null && ACTIVE_RUN_STATUSES.has(thread.latestRun.status);
  return {
    working: candidates.filter(isWorking),
    finished: candidates.filter((thread) => !isWorking(thread)).slice(0, recentLimit),
  };
}
