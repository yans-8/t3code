import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  type OrchestrationV2ProjectedTurnItem,
  type ScopedThreadRef,
  sessionThreadTag,
} from "@t3tools/contracts";

const MAX_VISIBLE_LANES = 3;
/** Narrower than this, a lane's composer and email card stop fitting. */
const LANE_MIN_WIDTH_PX = 340;

type LaneThread = Pick<
  EnvironmentThreadShell,
  "environmentId" | "id" | "createdAt" | "archivedAt" | "deletedAt" | "settledOverride"
> & { readonly source: { readonly tags?: ReadonlyArray<string> | undefined } };

/**
 * A session's open lanes: threads beside the coordinator tagged with its session, oldest first.
 * A lane closes when it is settled, archived or deleted.
 */
export function listSessionLaneThreads<T extends LaneThread>(
  threads: ReadonlyArray<T>,
  coordinator: ScopedThreadRef,
): T[] {
  const tag = sessionThreadTag(coordinator.threadId);
  return threads
    .filter(
      (thread) =>
        thread.environmentId === coordinator.environmentId &&
        thread.id !== coordinator.threadId &&
        thread.archivedAt === null &&
        thread.deletedAt === null &&
        thread.settledOverride !== "settled" &&
        (thread.source.tags ?? []).includes(tag),
    )
    .toSorted(
      (left, right) =>
        left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id),
    );
}

/** How many lanes fit side by side; all of them before the width is known. */
export function visibleLaneCount(widthPx: number | null): number {
  if (widthPx === null) return MAX_VISIBLE_LANES;
  return Math.min(MAX_VISIBLE_LANES, Math.max(1, Math.floor(widthPx / LANE_MIN_WIDTH_PX)));
}

/**
 * The lanes shown side by side and the ones waiting as tabs. A promoted waiting lane takes the
 * last visible slot; the lane it displaces waits in its usual place.
 */
export function splitLanes<T extends { readonly key: string }>(
  lanes: ReadonlyArray<T>,
  visibleCount: number,
  promotedKey: string | null,
): { readonly visible: ReadonlyArray<T>; readonly waiting: ReadonlyArray<T> } {
  const count = Math.max(1, visibleCount);
  const promotedIndex =
    promotedKey === null ? -1 : lanes.findIndex((lane) => lane.key === promotedKey);
  if (promotedIndex < count) {
    return { visible: lanes.slice(0, count), waiting: lanes.slice(count) };
  }
  const promoted = lanes[promotedIndex]!;
  return {
    visible: [...lanes.slice(0, count - 1), promoted],
    waiting: lanes.filter((lane, index) => index >= count - 1 && index !== promotedIndex),
  };
}

/** Lanes in `previous` that `next` no longer lists, in their old order. */
export function lanesThatLeft<T extends { readonly key: string }>(
  previous: ReadonlyArray<T>,
  next: ReadonlyArray<{ readonly key: string }>,
): T[] {
  const kept = new Set(next.map((lane) => lane.key));
  return previous.filter((lane) => !kept.has(lane.key));
}

/** What undoes a lane's close: an archived thread comes back, a settled one wakes. */
export function closedLaneUndo(
  thread: Pick<LaneThread, "archivedAt" | "deletedAt" | "settledOverride"> | null,
): "unarchive" | "unsettle" | null {
  if (thread === null || thread.archivedAt !== null) return "unarchive";
  if (thread.deletedAt !== null) return null;
  return thread.settledOverride === "settled" ? "unsettle" : null;
}

export type LaneArtifactKind = "plate" | "item";

type AssistantMessageItem = Extract<
  OrchestrationV2ProjectedTurnItem["item"],
  { readonly type: "assistant_message" }
>;

const FENCE = /^ {0,3}(`{3,}|~{3,})\s*([^\s`]*)/;
const TABLE_SEPARATOR = /^ {0,3}\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;

/** The language of each fenced block's opening line, and the lines outside any fence. */
function scanMarkdown(text: string): {
  readonly fenceLanguages: ReadonlyArray<string>;
  readonly proseLines: ReadonlyArray<string>;
} {
  const fenceLanguages: string[] = [];
  const proseLines: string[] = [];
  let open: string | null = null;
  for (const line of text.split("\n")) {
    const fence = FENCE.exec(line);
    if (open === null && fence) {
      open = fence[1]!;
      fenceLanguages.push(fence[2]!.toLowerCase());
    } else if (open !== null) {
      if (fence && fence[1]!.startsWith(open) && fence[2] === "") open = null;
    } else {
      proseLines.push(line);
    }
  }
  return { fenceLanguages, proseLines };
}

/** A GFM table: a row with a pipe over a delimiter row with one, outside code fences. */
export function hasMarkdownTable(text: string): boolean {
  const { proseLines } = scanMarkdown(text);
  return proseLines.some((line, index) => {
    const next = proseLines[index + 1];
    return (
      next !== undefined && line.includes("|") && next.includes("|") && TABLE_SEPARATOR.test(next)
    );
  });
}

export function hasEmailFence(text: string): boolean {
  return scanMarkdown(text).fenceLanguages.includes("email");
}

/**
 * The message a lane pins. The plate is the newest reply with a table; an item is the newest
 * reply with an email card, else the newest reply. Commentary and delivered notes never pin.
 */
export function pickLaneArtifact(
  items: ReadonlyArray<Pick<OrchestrationV2ProjectedTurnItem, "item">>,
  kind: LaneArtifactKind,
): AssistantMessageItem | null {
  let newestReply: AssistantMessageItem | null = null;
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index]!.item;
    if (item.type !== "assistant_message" || item.phase === "commentary" || item.delivery) {
      continue;
    }
    if (kind === "plate" ? hasMarkdownTable(item.text) : hasEmailFence(item.text)) return item;
    if (newestReply === null) newestReply = item;
  }
  return kind === "item" ? newestReply : null;
}
