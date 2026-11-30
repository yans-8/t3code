import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import type { OrchestrationV2ProjectedTurnItem } from "@t3tools/contracts";
import {
  emailEnvelopeFingerprint,
  isSuperhumanReceiptTool,
  readProjectedSuperhumanEvidence,
  superhumanThreadKey,
} from "@t3tools/shared/superhumanReceipt";
import type { AtlasEmailDraft, EmailDraft } from "./emailCards.ts";

type ConfirmedSend =
  | { readonly state: "sent" }
  | { readonly state: "scheduled"; readonly date: DateTime.Utc };
interface MailSnapshot {
  readonly key: string;
  readonly threadKey: string;
  readonly fingerprint?: string;
}

export function collectSuperhumanReceipts(rows: readonly OrchestrationV2ProjectedTurnItem[]) {
  const drafts = new Map<string, MailSnapshot>();
  const outcomes = new Map<string, ConfirmedSend>();
  const pending = new Map<string, string>();
  const currentUndoKeys = new Map<string, string>();
  for (const { item } of rows) {
    if (
      item.type !== "dynamic_tool" ||
      item.status !== "completed" ||
      !isSuperhumanReceiptTool(item.toolName)
    ) {
      continue;
    }
    const result = readProjectedSuperhumanEvidence(item.output);
    if (result && "key" in result && (result.kind !== "draft" || result.written)) {
      const previousUndoKey = currentUndoKeys.get(result.key);
      if (previousUndoKey !== undefined) pending.delete(previousUndoKey);
      currentUndoKeys.delete(result.key);
    }
    if (result?.kind === "draft") {
      if (result.written) outcomes.delete(result.key);
      drafts.set(result.key, result);
    } else if (result?.kind === "delivered" || result?.kind === "scheduled") {
      outcomes.set(
        result.key,
        result.kind === "delivered"
          ? { state: "sent" }
          : { state: "scheduled", date: DateTime.makeUnsafe(result.date) },
      );
    } else if (result?.kind === "reset" || result?.kind === "pending") {
      outcomes.delete(result.key);
      if (result.kind === "pending" && result.undoKey) {
        pending.set(result.undoKey, result.key);
        currentUndoKeys.set(result.key, result.undoKey);
      }
    } else if (result?.kind === "undo") {
      const key = pending.get(result.undoKey);
      if (key !== undefined) {
        pending.delete(result.undoKey);
        currentUndoKeys.delete(key);
        outcomes.delete(key);
      }
    }
  }
  return { drafts, outcomes };
}

export function receiptForEmail(
  receipts: ReturnType<typeof collectSuperhumanReceipts>,
  draft: EmailDraft,
) {
  if (receipts.outcomes.size === 0) return null;
  const fingerprint = emailEnvelopeFingerprint(draft);
  if (!fingerprint) return null;
  const thread = draft.thread === null ? null : superhumanThreadKey(draft.thread);
  let match: string | undefined;
  for (const snapshot of receipts.drafts.values()) {
    if (snapshot.fingerprint !== fingerprint || (thread && snapshot.threadKey !== thread)) continue;
    if (match) return null;
    match = snapshot.key;
  }
  return (match && receipts.outcomes.get(match)) || null;
}

export function formatEmailReceiptTime(date: DateTime.Utc) {
  return DateTime.toDate(date).toLocaleString(undefined, {
    timeZone: "America/New_York",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function isApprovedEmailCommand(command: string, draft: AtlasEmailDraft) {
  const match =
    /(?:^|[\s/])send_approved\.py["']?\s+["']?([\w.:-]+)["']?\s+--approve\s+["']?([\w.:-]+)["']?(?=\s|$)/.exec(
      command,
    );
  return match?.[1] === draft.taskId && match[2] === draft.code;
}

export function readEmailSendOutcome(output: string | undefined, draft: AtlasEmailDraft) {
  if (!output) return null;
  const json = output.slice(output.indexOf("{"), output.lastIndexOf("}") + 1);
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    return null;
  }
  if (!value || typeof value !== "object" || !("state" in value)) return null;
  if ("thread_id" in value && draft.thread && value.thread_id !== draft.thread) return null;
  if (
    value.state === "scheduled" &&
    "scheduled_for" in value &&
    typeof value.scheduled_for === "string"
  ) {
    const date = DateTime.make(value.scheduled_for);
    return Option.isSome(date) ? { state: "scheduled" as const, date: date.value } : null;
  }
  if (value.state === "sent" && "draft_id" in value && typeof value.draft_id === "string") {
    return { state: "sent" as const };
  }
  if (value.state === "held" || value.state === "uncertain") {
    return {
      state: value.state as "held" | "uncertain",
      reason: "reason" in value && typeof value.reason === "string" ? value.reason : null,
    };
  }
  return null;
}

type SendCommand = Pick<
  Extract<OrchestrationV2ProjectedTurnItem["item"], { type: "command_execution" }>,
  "status" | "exitCode" | "output" | "outputIndicatesFailure"
>;

export function readAtlasCommandOutcome(command: SendCommand, draft: AtlasEmailDraft) {
  const failed =
    command.status === "failed" ||
    command.status === "cancelled" ||
    command.status === "interrupted" ||
    (command.status === "completed" &&
      (command.outputIndicatesFailure === true || (command.exitCode ?? 0) !== 0));
  if (!failed && command.status !== "completed") return null;
  const parsed = readEmailSendOutcome(command.output, draft);
  if (failed && parsed?.state !== "held" && parsed?.state !== "uncertain") {
    // A command may fail after dispatching the mail. A retry needs delivery evidence.
    return { state: "uncertain" as const, reason: null };
  }
  return parsed;
}
