import type {
  EnvironmentId,
  OrchestrationV2Run,
  OrchestrationV2RunStatus,
  RunId,
} from "@t3tools/contracts";

import { announcedRun } from "../state/threadActivityAnnouncement.ts";

/**
 * The provider's predicted next prompt ("predictive text"): which suggestion a composer offers,
 * which ones the user dismissed, and what accepting one puts in the draft. Accepting only fills
 * the composer; sending stays the user's tap, or auto-continue under its own safety rules.
 */
export interface PromptSuggestionLatestRun {
  readonly runId: RunId;
  readonly status: OrchestrationV2RunStatus;
  readonly startedAt: string | null;
}

/**
 * The suggestion while the run that produced it is the thread's latest completed run. A message
 * promoted to Steer leaves its queued run cancelled before it started, still the latest run, so
 * the comparison skips to the last run that ran. Detail can lag the shell, so it skips only once
 * the runs include that cancelled run.
 */
export function offeredPromptSuggestion<Suggestion extends { readonly runId: RunId }>(
  suggestion: Suggestion | null | undefined,
  latestRun: PromptSuggestionLatestRun | null | undefined,
  runs: ReadonlyArray<OrchestrationV2Run>,
): Suggestion | null {
  const run = announcedRun(latestRun ?? null, runs);
  const skippedUnseenRun =
    latestRun != null &&
    run?.runId !== latestRun.runId &&
    !runs.some(
      (candidate) =>
        candidate.id === latestRun.runId &&
        candidate.status === "cancelled" &&
        candidate.startedAt === null,
    );
  return suggestion &&
    !skippedUnseenRun &&
    run?.runId === suggestion.runId &&
    run.status === "completed"
    ? suggestion
    : null;
}

/**
 * The suggestion to insert when the user accepts it. The offer can unmount a render after typing
 * starts, so a late accept must not prepend the suggestion to a draft that has text.
 */
export function promptSuggestionToAccept(suggestion: string | null, draft: string): string | null {
  return draft.length === 0 ? suggestion : null;
}

// Dismissed suggestions, keyed by environment and run, shared by every mounted composer and kept
// across remounts. Run ids derive from thread ids, which can repeat across environments.
let dismissedKeys: ReadonlySet<string> = new Set();
const listeners = new Set<() => void>();

const dismissKey = (environmentId: EnvironmentId | string, runId: RunId) =>
  `${environmentId}\u0000${runId}`;

export const subscribeDismissedPromptSuggestions = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const readDismissedPromptSuggestions = () => dismissedKeys;

export function isPromptSuggestionDismissed(
  dismissed: ReadonlySet<string>,
  environmentId: EnvironmentId | string,
  runId: RunId,
): boolean {
  return dismissed.has(dismissKey(environmentId, runId));
}

/** Hides the run's suggestion in every composer until the thread completes another run. */
export function dismissPromptSuggestion(environmentId: EnvironmentId | string, runId: RunId): void {
  const key = dismissKey(environmentId, runId);
  if (dismissedKeys.has(key)) return;
  dismissedKeys = new Set(dismissedKeys).add(key);
  for (const listener of listeners) listener();
}
