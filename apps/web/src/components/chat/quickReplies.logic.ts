import type { RunId } from "@t3tools/contracts";

import type { TimelineEntry } from "../../session-logic";

export * from "@t3tools/client-runtime/personal/quick-replies";

/** The text of the run's last assistant message, or null when the timeline has none yet. */
export function lastAssistantMessageText(
  entries: ReadonlyArray<TimelineEntry>,
  runId: RunId,
): string | null {
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index];
    if (entry?.kind !== "message") continue;
    if (entry.message.role === "assistant" && entry.message.runId === runId) {
      return entry.message.text;
    }
  }
  return null;
}
