import {
  emailDraftsInMarkdown,
  emailVersion,
  isAtlasDraft,
  type AtlasEmailDraft,
} from "@t3tools/client-runtime/personal/email-cards";
import {
  isApprovedEmailCommand,
  readAtlasCommandOutcome,
} from "@t3tools/client-runtime/personal/email-send-outcome";
import { splitEmailFences } from "@t3tools/client-runtime/personal/session-mode";
import type { OrchestrationV2ProjectedTurnItem, RunId, ScopedThreadRef } from "@t3tools/contracts";

type Rows = readonly OrchestrationV2ProjectedTurnItem[];

interface Approval {
  readonly reviewState?: "pending" | "check";
  readonly messageId: string;
  readonly draft: AtlasEmailDraft;
  readonly sourceText: string;
}

export interface FocusedApprovalTarget extends Approval {
  readonly ref: ScopedThreadRef;
  readonly threadTitle: string;
}

function mailIn(row: OrchestrationV2ProjectedTurnItem) {
  const item = row.item;
  if (
    row.visibility !== "local" ||
    item.type !== "assistant_message" ||
    item.streaming ||
    item.status !== "completed"
  )
    return [];
  return emailDraftsInMarkdown(item.text).filter(isAtlasDraft);
}

function sourceText(row: OrchestrationV2ProjectedTurnItem): string {
  return row.item.type === "assistant_message"
    ? splitEmailFences(row.item.text)
        .flatMap((segment) => (segment.kind === "markdown" ? [segment.text] : []))
        .join("\n\n")
        .trim() || row.item.text
    : "";
}

/** Keep a review attached to its task when a later turn publishes a new envelope or approval code. */
export function latestFocusedApprovalForTask(rows: Rows, taskId: string): Approval | null {
  for (let index = rows.length - 1; index >= 0; index--) {
    const row = rows[index]!;
    const draft = mailIn(row).findLast((candidate) => candidate.taskId === taskId);
    if (draft) return { messageId: row.item.id, draft, sourceText: sourceText(row) };
  }
  return null;
}

/** New mail belongs to the just-completed run. Only a known held task may come from an older run. */
export function discoverFocusedApprovals(
  rows: Rows,
  latestRun: RunId | null,
  heldTask: string | null,
): Approval[] {
  const latest = new Map<string, Approval>();
  const versions = new Map<string, string>();
  const ambiguous = new Set<string>();
  for (const row of rows) {
    for (const draft of mailIn(row)) {
      const key = JSON.stringify([draft.taskId, draft.code]);
      const version = emailVersion(draft);
      if (versions.has(key) && versions.get(key) !== version) ambiguous.add(key);
      versions.set(key, version);
      if (row.item.runId === latestRun || draft.taskId === heldTask) {
        latest.set(draft.taskId, { messageId: row.item.id, draft, sourceText: sourceText(row) });
      } else {
        latest.delete(draft.taskId);
      }
    }
  }
  const result: Approval[] = [];
  for (const approval of latest.values()) {
    const { draft } = approval;
    if (ambiguous.has(JSON.stringify([draft.taskId, draft.code]))) {
      result.push({ ...approval, reviewState: "check" });
      continue;
    }
    const command = rows.findLast(
      ({ visibility, item }) =>
        visibility === "local" &&
        item.type === "command_execution" &&
        isApprovedEmailCommand(item.input, draft),
    )?.item;
    const outcome =
      command?.type === "command_execution" ? readAtlasCommandOutcome(command, draft) : null;
    if (outcome?.state === "sent" || outcome?.state === "scheduled") continue;
    result.push(
      outcome
        ? { ...approval, reviewState: "check" }
        : command
          ? { ...approval, reviewState: "pending" }
          : approval,
    );
  }
  return result;
}
