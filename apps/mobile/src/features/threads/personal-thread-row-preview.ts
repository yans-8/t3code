import { msg, part, plural } from "gt-react-native";

import { m, type MessageResolver } from "../../i18n/messages";
import type { ThreadListV2Status } from "./threadListV2";

/** What the row's emoji tile says: a ring while it runs, an amber dot while it waits on you. */
export type ThreadTileState = "running" | "needsYou" | null;

/** The color the preview's leading label takes. */
export type ThreadRowPreviewTone = "needsYou" | "running" | "danger" | "warning" | "done" | "muted";

export interface ThreadRowPreview {
  readonly tone: ThreadRowPreviewTone | null;
  /** The state, such as "Answer a question" or "Running"; null for a plain detail line. */
  readonly label: string | null;
  /** What follows the label after a middle dot. */
  readonly detail: string | null;
}

export interface ThreadRowPreviewInput {
  readonly status: ThreadListV2Status;
  /** `resolveNeedsYouReason`, already resolved to text; null when the thread is not waiting. */
  readonly needsYouReason: string | null;
  readonly unread: boolean;
  readonly goalActive: boolean;
  readonly lastError: string | null;
  readonly subagents: number;
}

export function resolveThreadTileState(
  input: Pick<ThreadRowPreviewInput, "status" | "needsYouReason">,
): ThreadTileState {
  if (
    input.needsYouReason !== null ||
    input.status === "approval" ||
    input.status === "input" ||
    input.status === "request"
  ) {
    return "needsYou";
  }
  return input.status === "working" || input.status === "preparing" ? "running" : null;
}

/**
 * The row's second line: what is happening now, or nothing for a thread at rest. The thread shell
 * carries no message text (the server keeps bodies out of shell rows), so a resting row cannot
 * quote the last reply; it stays one line rather than repeat its project on every row.
 */
export function resolveThreadRowPreview(
  input: ThreadRowPreviewInput,
  resolve: MessageResolver = m,
): ThreadRowPreview {
  const tile = resolveThreadTileState(input);
  if (tile === "needsYou") {
    const label =
      input.needsYouReason ??
      (input.status === "approval"
        ? resolve(msg("Approve a request"))
        : input.status === "request"
          ? resolve(msg("Review a guest message"))
          : resolve(msg("Answer a question")));
    return { tone: "needsYou", label, detail: null };
  }
  if (tile === "running") {
    const count = input.subagents;
    const subagents =
      count > 0
        ? resolve(
            msg`${plural(
              { count },
              {
                one: part`${{ count }} subagent`,
                other: part`${{ count }} subagents`,
              },
            )}`,
          )
        : null;
    return {
      tone: "running",
      label:
        input.status === "preparing"
          ? resolve(msg({ context: "thread status, its workspace is being set up" })`Setting up`)
          : input.goalActive
            ? resolve(msg({ context: "thread status, working toward a goal" })`Goal`)
            : resolve(msg({ context: "thread status, an agent is running" })`Running`),
      detail: subagents,
    };
  }
  if (input.status === "failed" || input.status === "limited") {
    return {
      tone: input.status === "failed" ? "danger" : "warning",
      label:
        input.status === "failed"
          ? resolve(msg({ context: "thread status" })`Failed`)
          : resolve(msg({ context: "thread status, usage limit reached" })`Limited`),
      detail: input.lastError?.trim() || null,
    };
  }
  if (input.status === "waiting") {
    return {
      tone: "muted",
      label: resolve(msg({ context: "thread status" })`Waiting`),
      detail: null,
    };
  }
  if (input.status === "connecting" || input.status === "reconnecting") {
    return {
      tone: "muted",
      label: resolve(msg({ context: "connection status" })`Connecting`),
      detail: null,
    };
  }
  if (input.status === "offline") {
    return {
      tone: "muted",
      label: resolve(msg({ context: "connection status" })`Offline`),
      detail: null,
    };
  }
  if (input.unread) {
    return {
      tone: "done",
      label: resolve(msg({ context: "thread status, turn finished" })`Done`),
      detail: null,
    };
  }
  return { tone: null, label: null, detail: null };
}
