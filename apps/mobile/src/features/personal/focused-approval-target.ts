import { useAtomValue } from "@effect/atom-react";
import { EnvironmentSupervisor } from "@t3tools/client-runtime/connection";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import {
  emailCardKey,
  emailVersion,
  type EmailDraft,
} from "@t3tools/client-runtime/personal/email-cards";
import { createEnvironmentQueryAtomFamily } from "@t3tools/client-runtime/state/runtime";
import { ThreadSnapshotLoader } from "@t3tools/client-runtime/state/threads";
import type { RunId, ScopedThreadRef, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Semaphore from "effect/Semaphore";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { AsyncResult, Atom } from "effect/reactivity";

import { connectionAtomRuntime } from "../../connection/runtime";
import { environmentThreadShells } from "../../state/threads";
import {
  emailCardStatesKey,
  readDeviceMark,
  subscribeDeviceMark,
  writeDeviceMark,
} from "../threads/personal/deviceMarks";
import { emailHoldsAtom } from "./email-review-holds";
import { discoverFocusedApprovals, type FocusedApprovalTarget } from "./focused-approval-version";
import { needsYouQueueAtom } from "./needs-you-state";

export type { FocusedApprovalTarget } from "./focused-approval-version";

// The phone can fetch omitted receipt details while reviewing. Remember exactly which envelope
// was confirmed so dismissing the review cannot advertise it again from an older snapshot.
const deviceMarkAtom = Atom.family((key: string) =>
  Atom.make((get) => {
    get.addFinalizer(subscribeDeviceMark(key, () => get.setSelf(readDeviceMark(key))));
    return readDeviceMark(key);
  }).pipe(Atom.setIdleTTL(0)),
);

function receiptKey(threadKey: string, draft: EmailDraft) {
  return JSON.stringify(["focused-mail-receipt", threadKey, draft.taskId]);
}

export function recordFocusedApprovalReceipt(ref: ScopedThreadRef, draft: EmailDraft) {
  const key = receiptKey(scopedThreadKey(ref), draft);
  const version = emailVersion(draft);
  if (readDeviceMark(key) === version) return;
  writeDeviceMark(key, version);
}

const snapshotReads = Semaphore.makeUnsafe(2);
// Shells omit message bodies. Inspect each unread completion once, using the same bounded
// HTTP snapshot as opening a thread. A negative result retains no transcript or live stream.
const requests = createEnvironmentQueryAtomFamily(connectionAtomRuntime, {
  label: "mobile:focused-approval:completion",
  staleTimeMs: Number.POSITIVE_INFINITY,
  idleTtlMs: 60_000,
  execute: Effect.fn("focusedApproval.read")(function* (input: {
    readonly threadId: ThreadId;
    readonly runId: RunId | null;
    readonly heldTask: string | null;
    readonly completion: number;
  }) {
    const supervisor = yield* EnvironmentSupervisor.EnvironmentSupervisor;
    const prepared = yield* SubscriptionRef.get(supervisor.prepared);
    if (Option.isNone(prepared)) return [];
    const loader = yield* ThreadSnapshotLoader;
    const result = yield* loader
      .load(prepared.value, input.threadId)
      .pipe(snapshotReads.withPermit);
    if (result._tag !== "present") return [];
    return discoverFocusedApprovals(
      result.snapshot.projection.visibleTurnItems,
      input.runId,
      input.heldTask,
    );
  }),
});

const targets = Atom.family((originKey: string | null) =>
  Atom.make((get): readonly FocusedApprovalTarget[] => {
    if (originKey === "") return [];
    const result: FocusedApprovalTarget[] = [];
    const holds = get(emailHoldsAtom);
    for (const entry of get(needsYouQueueAtom)) {
      if (entry.key === originKey) continue;
      const held = holds.get(entry.key);
      if (!entry.reviewCompletion && !held) continue;
      const shell = get(environmentThreadShells.quietThreadShellAtom(entry.ref));
      if (!shell || shell.deletedAt !== null) continue;
      const found = get(
        requests({
          environmentId: entry.ref.environmentId,
          input: {
            threadId: entry.ref.threadId,
            runId: shell.latestRun?.runId ?? null,
            heldTask: held?.task ?? null,
            completion: entry.sinceMs,
          },
        }),
      );
      if (!AsyncResult.isSuccess(found)) continue;
      const states = get(deviceMarkAtom(emailCardStatesKey(entry.key)));
      for (const approval of found.value) {
        if (
          get(deviceMarkAtom(receiptKey(entry.key, approval.draft))) ===
          emailVersion(approval.draft)
        )
          continue;
        const key = emailCardKey(approval.draft);
        const action = states && typeof states === "object" ? Reflect.get(states, key) : null;
        if (action === "skipped" || action === "edit-sent") continue;
        const reviewState =
          approval.reviewState ??
          (held?.task === approval.draft.taskId ? "check" : undefined) ??
          (action === "approved" || action === "sent" ? "pending" : undefined);
        result.push({
          ...approval,
          ...(reviewState ? { reviewState } : {}),
          ref: entry.ref,
          threadTitle: shell.title,
        });
        if (originKey !== null) return result;
      }
    }
    return result;
  }).pipe(Atom.setIdleTTL(0)),
);

export function useFocusedApprovalTarget(originRef: ScopedThreadRef | null) {
  return useAtomValue(targets(originRef ? scopedThreadKey(originRef) : ""))[0] ?? null;
}

export function useQueueMailApprovals() {
  return useAtomValue(targets(null));
}
