import type { ThreadStructureVisibleTurnItem } from "@t3tools/client-runtime/state/models";
import {
  emailEnvelopeFingerprint,
  isSuperhumanReceiptTool,
  readProjectedSuperhumanEvidence,
  superhumanThreadKey,
} from "@t3tools/shared/superhumanReceipt";
import { createContext } from "react";

import type { AtlasEmailDraft, EmailDraft } from "./EmailCard.logic";

export const EmailSendCommands = createContext<readonly ThreadStructureVisibleTurnItem[]>([]);

type ConfirmedSend =
  | { readonly state: "sent" }
  | { readonly state: "scheduled"; readonly date: Date };
interface MailSnapshot {
  readonly key: string;
  readonly threadKey: string;
  readonly fingerprint?: string;
}

export function collectSuperhumanReceipts(rows: readonly ThreadStructureVisibleTurnItem[]) {
  const drafts = new Map<string, MailSnapshot>();
  const appDrafts = new Map<string, string>();
  const outcomes = new Map<string, ConfirmedSend>();
  const pending = new Map<string, string>();
  const evidence = new Map<
    string,
    Extract<ThreadStructureVisibleTurnItem["item"], { type: "dynamic_tool" }>
  >();
  const pendingDrafts = new Set<string>();
  for (const { item, sourceItemId } of rows) {
    if (
      item.type !== "dynamic_tool" ||
      item.status !== "completed" ||
      !isSuperhumanReceiptTool(item.toolName)
    ) {
      continue;
    }
    const result = readProjectedSuperhumanEvidence(item.output);
    if (result?.kind === "draft") {
      if (
        result.written ||
        (drafts.has(result.key) && drafts.get(result.key)?.fingerprint !== result.fingerprint)
      ) {
        outcomes.delete(result.key);
        pendingDrafts.delete(result.key);
      }
      drafts.set(result.key, result);
      appDrafts.set(sourceItemId, result.key);
    } else if (result?.kind === "delivered" || result?.kind === "scheduled") {
      pendingDrafts.delete(result.key);
      evidence.set(result.key, item);
      outcomes.set(
        result.key,
        result.kind === "delivered"
          ? { state: "sent" }
          : { state: "scheduled", date: new Date(result.date) },
      );
    } else if (result?.kind === "reset" || result?.kind === "pending") {
      outcomes.delete(result.key);
      if (result.kind === "pending") pendingDrafts.add(result.key);
      else pendingDrafts.delete(result.key);
      if (result.kind === "pending" && result.undoKey) pending.set(result.undoKey, result.key);
    } else if (result?.kind === "undo") {
      const key = pending.get(result.undoKey);
      if (key) {
        outcomes.delete(key);
        pendingDrafts.delete(key);
        pending.delete(result.undoKey);
      }
    }
  }
  return { drafts, appDrafts, outcomes, pendingDrafts, evidence };
}

export const SuperhumanReceipts = createContext(collectSuperhumanReceipts([]));

export function matchingDraftKey(
  receipts: ReturnType<typeof collectSuperhumanReceipts>,
  draft: EmailDraft,
) {
  const fingerprint = emailEnvelopeFingerprint(draft);
  if (!fingerprint) return null;
  const thread = draft.thread === null ? null : superhumanThreadKey(draft.thread);
  let match: string | undefined;
  for (const snapshot of receipts.drafts.values()) {
    if (snapshot.fingerprint !== fingerprint || (thread && snapshot.threadKey !== thread)) continue;
    if (match) return null;
    match = snapshot.key;
  }
  return match ?? null;
}

export function receiptForEmail(
  receipts: ReturnType<typeof collectSuperhumanReceipts>,
  draft: EmailDraft,
) {
  const key = matchingDraftKey(receipts, draft);
  return key ? (receipts.outcomes.get(key) ?? null) : null;
}

export function hasPendingEmailSend(
  receipts: ReturnType<typeof collectSuperhumanReceipts>,
  draft: EmailDraft,
) {
  if (!receipts.pendingDrafts.size) return false;
  const key = matchingDraftKey(receipts, draft);
  return key !== null && receipts.pendingDrafts.has(key);
}

export function formatEmailReceiptTime(date: Date) {
  return date.toLocaleString(undefined, {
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
    const date = new Date(value.scheduled_for);
    return Number.isFinite(date.getTime()) ? { state: "scheduled" as const, date } : null;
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
