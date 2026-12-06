import type { OrchestrationV2ProjectedTurnItem, RunId } from "@t3tools/contracts";

import { approvePrompt, findEmailDrafts, isAtlasDraft, sendPrompt } from "./chat/EmailCard.logic";
import {
  collectSuperhumanReceipts,
  isApprovedEmailCommand,
  matchingDraftKey,
  readEmailSendOutcome,
} from "./chat/EmailSendOutcome";
import { pinnedCardSummary } from "./sessionMode/sessionMode.logic";

type Rows = readonly OrchestrationV2ProjectedTurnItem[];

export function threadReviewSummary(rows: Rows, requestId?: string | null) {
  for (let i = rows.length - 1; i >= 0; i--) {
    const item = rows[i]!.item;
    if (requestId) {
      if (item.type === "approval_request" && item.requestId === requestId)
        return item.prompt ?? item.reason ?? null;
      if (item.type === "user_input_request" && item.requestId === requestId)
        return item.questions[0]?.question ?? null;
    } else if (item.type === "assistant_message" && item.phase !== "commentary" && !item.delivery) {
      return pinnedCardSummary(item.text);
    }
  }
  return null;
}

/** A send-only turn with a matching receipt has already updated its original mail card. */
export function isConfirmedMailTurn(rows: Rows, runId: RunId | null) {
  if (!runId) return false;
  const user = rows.findLast(
    ({ item }) => item.type === "user_message" && item.runId === runId,
  )?.item;
  if (user?.type !== "user_message" || !user.text.startsWith("Approved:")) return false;
  for (let i = rows.length - 1; i >= 0; i--) {
    const item = rows[i]!.item;
    if (
      item.type !== "assistant_message" ||
      item.runId === runId ||
      !item.text.includes("```email")
    )
      continue;
    for (const draft of findEmailDrafts(item.text)) {
      if (isAtlasDraft(draft)) {
        if (user.text !== approvePrompt(draft)) continue;
        const execution = rows.findLast(
          ({ item }) =>
            item.runId === runId &&
            item.type === "command_execution" &&
            isApprovedEmailCommand(item.input, draft),
        )?.item;
        if (execution?.type !== "command_execution") return false;
        const state = readEmailSendOutcome(execution.output, draft)?.state;
        return state === "sent" || state === "scheduled";
      }
      if (user.text === sendPrompt(draft)) {
        const receipts = collectSuperhumanReceipts(rows);
        const key = matchingDraftKey(receipts, draft);
        return (
          key !== null && receipts.outcomes.has(key) && receipts.evidence.get(key)?.runId === runId
        );
      }
    }
  }
  return false;
}
