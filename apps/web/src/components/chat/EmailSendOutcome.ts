import type { ThreadStructureVisibleTurnItem } from "@t3tools/client-runtime/state/models";
import { createContext } from "react";

import type { AtlasEmailDraft } from "./EmailCard.logic";

export const EmailSendCommands = createContext<readonly ThreadStructureVisibleTurnItem[]>([]);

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
