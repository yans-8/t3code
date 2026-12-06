import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  type OrchestrationV2ProjectedTurnItem,
  type ScopedThreadRef,
  SESSION_COORDINATOR_TAG,
  sessionCoordinatorIdFromTag,
  sessionThreadTag,
  ThreadId,
} from "@t3tools/contracts";

import { readSessionPlate } from "./sessionPlate";
import { findEmailDrafts } from "../chat/EmailCard.logic";

/** Side-by-side lanes on Mac and web. */
export type SessionLaneFit = "desktop";

const LANE_FIT: Record<
  SessionLaneFit,
  { readonly maxVisible: number; readonly minWidthPx: number; readonly tabStripWidthPx: number }
> = {
  // Narrower than 340px, a lane's composer and email card stop fitting a mouse layout.
  desktop: { maxVisible: 3, minWidthPx: 340, tabStripWidthPx: 32 },
};

type LaneThread = Pick<
  EnvironmentThreadShell,
  "environmentId" | "id" | "createdAt" | "archivedAt" | "deletedAt" | "settledOverride"
> & { readonly source: { readonly tags?: ReadonlyArray<string> | undefined } };

/** Lane tags also identify coordinators opened before we started recording session visits. */
export function sessionCoordinatorKeys(threads: ReadonlyArray<LaneThread>): ReadonlySet<string> {
  const keys = new Set<string>();
  for (const thread of threads) {
    for (const tag of thread.source.tags ?? []) {
      const coordinatorId =
        tag === SESSION_COORDINATOR_TAG ? thread.id : sessionCoordinatorIdFromTag(tag);
      if (coordinatorId) {
        keys.add(
          scopedThreadKey(scopeThreadRef(thread.environmentId, ThreadId.make(coordinatorId))),
        );
      }
    }
  }
  return keys;
}

export function sidebarSessionLanes<T extends LaneThread>(threads: ReadonlyArray<T>) {
  const keyOf = (thread: T) => scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
  const keys = new Set(threads.map(keyOf));
  const parentByLane = new Map<string, string>();
  const lanesByParent = new Map<string, T[]>();
  for (const thread of threads) {
    const key = keyOf(thread);
    for (const tag of thread.source.tags ?? []) {
      const parentId = sessionCoordinatorIdFromTag(tag);
      if (!parentId) continue;
      const parent = scopedThreadKey(scopeThreadRef(thread.environmentId, ThreadId.make(parentId)));
      if (!keys.has(parent)) continue;
      let ancestor: string | undefined = parent;
      while (ancestor !== undefined && ancestor !== key) ancestor = parentByLane.get(ancestor);
      if (ancestor === key) continue;
      parentByLane.set(key, parent);
      const lanes = lanesByParent.get(parent);
      if (lanes) lanes.push(thread);
      else lanesByParent.set(parent, [thread]);
      break;
    }
  }
  for (const lanes of lanesByParent.values()) {
    lanes.sort(
      (left, right) =>
        left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id),
    );
  }
  return { parentByLane, lanesByParent };
}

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
export function visibleLaneCount(widthPx: number | null, fit: SessionLaneFit = "desktop"): number {
  const { maxVisible, minWidthPx } = LANE_FIT[fit];
  if (widthPx === null) return maxVisible;
  return Math.min(maxVisible, Math.max(1, Math.floor(widthPx / minWidthPx)));
}

/** Lane slots in an area: the tabs show only when lanes overflow, and then take room. */
export function laneSlotCount(
  laneCount: number,
  areaWidthPx: number | null,
  fit: SessionLaneFit,
): number {
  const fitAll = visibleLaneCount(areaWidthPx, fit);
  if (laneCount <= fitAll || areaWidthPx === null) return fitAll;
  return visibleLaneCount(areaWidthPx - LANE_FIT[fit].tabStripWidthPx, fit);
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
 * The message a lane pins. The plate is the newest published task table; an item is the newest
 * reply with an email card, else the newest reply. Commentary and delivered notes never pin.
 */
export function pickLaneArtifact(
  items: ReadonlyArray<Pick<OrchestrationV2ProjectedTurnItem, "item">>,
  kind: LaneArtifactKind,
): AssistantMessageItem | null {
  let newestReply: AssistantMessageItem | null = null;
  let legacyPlate: AssistantMessageItem | null = null;
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index]!.item;
    if (item.type !== "assistant_message" || item.phase === "commentary" || item.delivery) {
      continue;
    }
    if (kind === "plate") {
      const plate = readSessionPlate(item.text);
      if (plate?.published || item.text.trimStart().startsWith("<!-- t3:plate-empty -->"))
        return item;
      if (plate && !legacyPlate) legacyPlate = item;
    } else if (hasEmailFence(item.text)) return item;
    if (newestReply === null) newestReply = item;
  }
  return kind === "item" ? newestReply : legacyPlate;
}

const MARKDOWN_LINE_MARKERS = /^\s{0,3}(#{1,6}\s+|[-*+>]\s+|\d+[.)]\s+)+/;
const MARKDOWN_INLINE_MARKERS = /\*\*|__|`/g;

/**
 * One line that stands for a pinned card when it is collapsed: the email's subject, else the
 * first line of prose with its markdown markers and table pipes taken out.
 */
export function pinnedCardSummary(text: string): string | null {
  const subject = findEmailDrafts(text).findLast((draft) => draft.subject.trim().length > 0);
  if (subject) return subject.subject.trim();
  for (const line of scanMarkdown(text).proseLines) {
    if (TABLE_SEPARATOR.test(line) && line.includes("-")) continue;
    const plain = line
      .replace(MARKDOWN_LINE_MARKERS, "")
      .replace(MARKDOWN_INLINE_MARKERS, "")
      .split("|")
      .map((cell) => cell.trim())
      .filter((cell) => cell.length > 0)
      .join(" · ");
    if (plain.length > 0) return plain;
  }
  return null;
}
