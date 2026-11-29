import { windowLastExchange } from "@t3tools/client-runtime/personal/session-mode";

import type { TimelineEntry } from "../../session-logic";

/** A timeline cut to its last exchange, with some entries shown elsewhere left out. */
export interface TimelineWindow {
  readonly lastExchangeOnly: true;
  /** Entry ids (message ids) shown elsewhere, such as a pinned reply. */
  readonly hiddenItemIds: ReadonlySet<string>;
}

export interface WindowedTimeline {
  readonly entries: ReadonlyArray<TimelineEntry>;
  /** Messages before the last exchange that the window leaves out. */
  readonly earlierCount: number;
}

/**
 * Keeps the entries from the last user message on, minus hidden ids. Expanded, or with no
 * earlier message to leave out, it keeps every entry that is not hidden.
 */
export function windowTimelineEntries(
  entries: ReadonlyArray<TimelineEntry>,
  window: TimelineWindow,
  expanded: boolean,
): WindowedTimeline {
  return windowLastExchange(entries, {
    id: (entry) => entry.id,
    isMessage: (entry) => entry.kind === "message",
    isUserMessage: (entry) => entry.kind === "message" && entry.message.role === "user",
    hiddenIds: window.hiddenItemIds,
    expanded,
  });
}
