import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { RunId } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { Atom } from "effect/reactivity";

import { environmentSummaries } from "./presentation";
import { environmentThreadShells } from "./threads";

const COMPUTER_USE_IDLE_MS = 2_000;

interface ComputerUseActivity {
  readonly runId: RunId;
  readonly expiresAt: number | null;
}

const computerUseActivityAtom = Atom.make((get) => {
  const previous = Option.getOrUndefined(get.self<ReadonlyMap<string, ComputerUseActivity>>());
  const connected = get(environmentSummaries.connectedEnvironmentIdsAtom);
  const threads = get(environmentThreadShells.quietThreadShellsAtom);
  const now = Date.now();
  const activity = new Map<string, ComputerUseActivity>();
  let nextExpiry = Infinity;
  for (const thread of threads) {
    const runId = thread.runtime?.activeRunId;
    if (!runId || !connected.includes(thread.environmentId)) continue;
    const key = scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
    if (thread.computerUseActive) {
      activity.set(key, { runId, expiresAt: null });
      continue;
    }
    const last = previous?.get(key);
    if (last?.runId !== runId || thread.runtime?.status !== "running") continue;
    // Bridge gaps between calls on the same run without keeping the cursor on indefinitely.
    const expiresAt = last.expiresAt ?? now + COMPUTER_USE_IDLE_MS;
    if (expiresAt <= now) continue;
    activity.set(key, { runId, expiresAt });
    nextExpiry = Math.min(nextExpiry, expiresAt);
  }
  if (Number.isFinite(nextExpiry)) {
    const timer = setTimeout(() => get.refreshSelf(), nextExpiry - now);
    get.addFinalizer(() => clearTimeout(timer));
  }
  return activity;
});

export const computerUseThreadKeysAtom = Atom.make((get): ReadonlySet<string> => {
  const activity = get(computerUseActivityAtom);
  const previous = Option.getOrUndefined(get.self<ReadonlySet<string>>());
  if (previous?.size === activity.size && [...activity.keys()].every((key) => previous.has(key))) {
    return previous;
  }
  return new Set(activity.keys());
});
