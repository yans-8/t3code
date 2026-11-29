import {
  isListedThreadLineage,
  isProviderNativeSubagentThread,
  type OrchestrationV2PendingRuntimeRequestSummary,
  type OrchestrationV2ThreadShell,
  type RunId,
  type ThreadId,
} from "@t3tools/contracts";
import { backgroundWorkHoldsCompletion } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import * as DateTime from "effect/DateTime";

/**
 * The server's reading of the web sidebar's Needs you reasons (`resolveNeedsYouReason` in
 * apps/web), from the same thread shells the clients get. English only: a push is shown by the
 * device's service worker, which has no catalog.
 */
export function ownNeedsYouReason(
  request: Pick<OrchestrationV2PendingRuntimeRequestSummary, "kind" | "userOnly">,
): string | null {
  switch (request.kind) {
    case "auth_refresh":
      return null;
    case "user_input":
      return request.userOnly === true ? "Sign in or enter a secret" : "Answer a question";
    case "command":
      return "Approve a command";
    case "file-change":
      return "Approve file changes";
    case "file-read":
      return "Approve a file read";
    case "mcp-elicitation":
      return "Answer a tool's request";
    case "permission":
      return "Grant a permission";
    default:
      return "Approve a request";
  }
}

type ShellRuntimeFields = Pick<
  OrchestrationV2ThreadShell,
  "activityRunStatus" | "status" | "pendingBackgroundTasks" | "latestRunId"
>;

/** The status clients show: a thread parked on background work it waits for reads as idle. */
function shellRuntimeStatus(thread: ShellRuntimeFields) {
  const parkAtIdle =
    backgroundWorkHoldsCompletion(thread.pendingBackgroundTasks ?? []) &&
    thread.status !== "failed";
  if (parkAtIdle) return "idle";
  if (thread.latestRunId === null) return null;
  return thread.activityRunStatus ?? thread.status;
}

const isLiveChildRun = (thread: Pick<OrchestrationV2ThreadShell, "activityRunStatus" | "status">) =>
  thread.activityRunStatus !== undefined
    ? thread.activityRunStatus !== null
    : thread.status === "preparing" ||
      thread.status === "starting" ||
      thread.status === "running" ||
      thread.status === "waiting";

/**
 * What a subagent or side chat's pending request asks of the user, shown on its listed parent,
 * or null when it does not reach the user: a coordinator answers its subagents' plain questions,
 * and provider-native subagents ask on their parent already.
 */
export function childNeedsYouReason(thread: OrchestrationV2ThreadShell): string | null {
  const request = thread.pendingRuntimeRequest;
  if (request === null || request.kind === "auth_refresh") return null;
  const question = request.kind === "user_input";
  if (thread.lineage.sideChat === true) {
    return question ? "Answer a subagent's question" : "Approve a subagent's request";
  }
  if (
    (thread.lineage.relationshipToParent !== "subagent" && thread.delegatedFrom === undefined) ||
    isProviderNativeSubagentThread(thread) ||
    !isLiveChildRun(thread)
  ) {
    return null;
  }
  if (question) return request.userOnly === true ? "Answer a subagent's question" : null;
  return "Approve a subagent's request";
}

/** Whether a thread that is not listed hands its asks to its parent. */
export const asksParent = (thread: Pick<OrchestrationV2ThreadShell, "lineage">) =>
  thread.lineage.parentThreadId !== null &&
  (thread.lineage.relationshipToParent === "subagent" || thread.lineage.sideChat === true);

export { isListedThreadLineage };

const DEBOUNCE_PRUNE_SIZE = 256;
const DEBOUNCE_FORGET_MS = 24 * 60 * 60 * 1000;

/**
 * One push per wait: a wait key (a request or a stuck run) is announced once, and a new wait on
 * the same thread inside `quietMs` of the last push is recorded but not announced, so a run of
 * back-to-back approvals reaches the device once.
 */
export class NeedsYouDebounce {
  private readonly last = new Map<string, { readonly waitKey: string; readonly sentAt: number }>();

  private readonly quietMs: number;

  constructor(quietMs: number) {
    this.quietMs = quietMs;
  }

  admit(threadKey: string, waitKey: string, nowMs: number): boolean {
    const previous = this.last.get(threadKey);
    if (previous?.waitKey === waitKey) return false;
    if (previous !== undefined && nowMs - previous.sentAt < this.quietMs) {
      this.last.set(threadKey, { waitKey, sentAt: previous.sentAt });
      return false;
    }
    if (this.last.size >= DEBOUNCE_PRUNE_SIZE) {
      for (const [key, entry] of this.last) {
        if (nowMs - entry.sentAt > DEBOUNCE_FORGET_MS) this.last.delete(key);
      }
    }
    this.last.set(threadKey, { waitKey, sentAt: nowMs });
    return true;
  }
}

const isWorkingStatus = (status: string | null) =>
  status === "preparing" || status === "starting" || status === "running";

const isActiveStatus = (status: string | null) =>
  isWorkingStatus(status) || status === "queued" || status === "waiting";

const blocksOnUser = (thread: Pick<OrchestrationV2ThreadShell, "pendingRuntimeRequest">) =>
  thread.pendingRuntimeRequest !== null && thread.pendingRuntimeRequest.kind !== "auth_refresh";

export interface StuckThread {
  readonly thread: OrchestrationV2ThreadShell;
  readonly runId: RunId;
}

/**
 * The web's stuck-thread rule (apps/web `scanStuckThreads`) over server shells: a listed thread
 * whose run is working, not waiting on the user, another thread or a working subagent, and whose
 * shell has not changed for `thresholdMs`. Returns the stuck ones and when the next would cross.
 */
export function scanStuckThreads(input: {
  readonly threads: ReadonlyArray<OrchestrationV2ThreadShell>;
  readonly nowMs: number;
  readonly thresholdMs: number;
}): { readonly stuck: ReadonlyArray<StuckThread>; readonly wakeInMs: number | null } {
  if (input.thresholdMs <= 0) return { stuck: [], wakeInMs: null };
  const heldParents = new Set<ThreadId>();
  for (const thread of input.threads) {
    const parentId = thread.lineage.parentThreadId;
    if (parentId === null || !asksParent(thread)) continue;
    // Subagent events land on the child, so a working or asking child stands in for its parent.
    if (isActiveStatus(shellRuntimeStatus(thread)) || blocksOnUser(thread)) {
      heldParents.add(parentId);
    }
  }
  const stuck: Array<StuckThread> = [];
  let wakeInMs = Number.POSITIVE_INFINITY;
  for (const thread of input.threads) {
    if (!isListedThreadLineage(thread.lineage) || thread.archivedAt !== null) continue;
    const runId = thread.activeRunId;
    if (
      runId === null ||
      !isWorkingStatus(shellRuntimeStatus(thread)) ||
      blocksOnUser(thread) ||
      thread.blockedOnThreadWait === true ||
      heldParents.has(thread.id)
    ) {
      continue;
    }
    const lastEventAt = DateTime.toEpochMillis(thread.updatedAt);
    const dueInMs = lastEventAt + input.thresholdMs - input.nowMs;
    if (dueInMs <= 0) {
      stuck.push({ thread, runId });
    } else {
      wakeInMs = Math.min(wakeInMs, dueInMs);
    }
  }
  return { stuck, wakeInMs: Number.isFinite(wakeInMs) ? wakeInMs : null };
}

/** Whether a thread is snoozed now, which keeps it out of Needs you on every client. */
export const isSnoozed = (
  thread: Pick<OrchestrationV2ThreadShell, "snoozedUntil">,
  nowMs: number,
): boolean =>
  thread.snoozedUntil !== undefined &&
  thread.snoozedUntil !== null &&
  DateTime.toEpochMillis(thread.snoozedUntil) > nowMs;
