import { readSessionPlate } from "./sessionPlate.ts";
export { readSessionPlate, plateLaneIdentity, type SessionPlate } from "./sessionPlate.ts";
/**
 * Session mode, shared by web and mobile: a coordinator thread pins its plate, and the threads
 * tagged with its session open beside it as lanes. Everything here is pure; the clients render.
 */
import {
  type OrchestrationV2ProjectedTurnItem,
  type OrchestrationV2RunStatus,
  SESSION_COORDINATOR_TAG,
  sessionThreadTag,
} from "@t3tools/contracts";
import type { ScopedThreadRef } from "@t3tools/contracts";

import { type EnvironmentThreadShell, threadRuntimeIsActive } from "../state/models.ts";

/**
 * Side-by-side lanes: Mac and web with a mouse, or an iPad. A phone pages one lane at a time.
 */
export type SessionLaneFit = "desktop" | "tablet";

/** Where a session's lanes come from: its own tagged threads, or every thread that needs the user. */
export type SessionLaneSource = "session" | "needs-you";

const LANE_FIT: Record<
  SessionLaneFit,
  { readonly maxVisible: number; readonly minWidthPx: number; readonly tabStripWidthPx: number }
> = {
  // Narrower than 340px, a lane's composer and email card stop fitting a mouse layout.
  desktop: { maxVisible: 3, minWidthPx: 340, tabStripWidthPx: 32 },
  // Two lanes beside the plate on an iPad in landscape, one in portrait; tabs are 44pt finger
  // targets. Below 300px a lane's composer footer overflows its controls.
  tablet: { maxVisible: 2, minWidthPx: 300, tabStripWidthPx: 44 },
};

type LaneThread = Pick<
  EnvironmentThreadShell,
  "environmentId" | "id" | "createdAt" | "archivedAt" | "deletedAt" | "settledOverride"
> & { readonly source: { readonly tags?: ReadonlyArray<string> | undefined } };

function isOpenLane(thread: LaneThread): boolean {
  return (
    thread.archivedAt === null && thread.deletedAt === null && thread.settledOverride !== "settled"
  );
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
  return [...threads]
    .filter(
      (thread) =>
        thread.environmentId === coordinator.environmentId &&
        thread.id !== coordinator.threadId &&
        isOpenLane(thread) &&
        (thread.source.tags ?? []).includes(tag),
    )
    .sort(
      (left, right) =>
        left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id),
    );
}

const SESSION_TAG_PREFIX = sessionThreadTag("");

export interface SessionCoordinatorSummary<T> {
  readonly thread: T;
  /** Lanes still open. */
  readonly openLaneCount: number;
  /** The coordinator's or a lane's latest activity, for ordering. */
  readonly lastActivityAt: string;
}

type CoordinatorThread = LaneThread & Pick<EnvironmentThreadShell, "updatedAt">;

/**
 * Sessions to reopen: every live thread that some thread in its environment names as its
 * session, newest activity first.
 */
export function listSessionCoordinators<T extends CoordinatorThread>(
  threads: ReadonlyArray<T>,
): SessionCoordinatorSummary<T>[] {
  const lanes = new Map<string, { open: number; lastAt: string }>();
  for (const thread of threads) {
    if (thread.deletedAt !== null) continue;
    for (const tag of thread.source.tags ?? []) {
      if (!tag.startsWith(SESSION_TAG_PREFIX)) continue;
      const key = `${thread.environmentId}\u0000${tag.slice(SESSION_TAG_PREFIX.length)}`;
      const entry = lanes.get(key) ?? { open: 0, lastAt: "" };
      if (isOpenLane(thread)) entry.open += 1;
      if (thread.updatedAt > entry.lastAt) entry.lastAt = thread.updatedAt;
      lanes.set(key, entry);
    }
  }
  const summaries: SessionCoordinatorSummary<T>[] = [];
  for (const thread of threads) {
    const entry = lanes.get(`${thread.environmentId}\u0000${thread.id}`);
    if (entry === undefined || thread.archivedAt !== null || thread.deletedAt !== null) continue;
    summaries.push({
      thread,
      openLaneCount: entry.open,
      lastActivityAt: entry.lastAt > thread.updatedAt ? entry.lastAt : thread.updatedAt,
    });
  }
  return summaries.sort(
    (left, right) =>
      right.lastActivityAt.localeCompare(left.lastActivityAt) ||
      left.thread.id.localeCompare(right.thread.id),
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

/** The phone pager's place: the lane shown, and its index when it was last seen. */
export interface LanePagerPosition {
  readonly key: string | null;
  readonly index: number;
}

/**
 * The lane the phone pager shows. It follows its lane when others open or close; when its own
 * lane closes, the neighbor that slid into its place, or the new last lane.
 */
export function resolvePagerIndex(
  keys: ReadonlyArray<string>,
  position: LanePagerPosition,
): number {
  if (keys.length === 0) return 0;
  const found = position.key === null ? -1 : keys.indexOf(position.key);
  if (found !== -1) return found;
  return Math.min(Math.max(0, position.index), keys.length - 1);
}

/** The page a horizontal scroller rests nearest; `scrollLeft` is negative right to left. */
export function pageIndexFromScroll(scrollLeft: number, pageWidth: number, count: number): number {
  if (pageWidth <= 0 || count === 0) return 0;
  return Math.min(count - 1, Math.max(0, Math.round(Math.abs(scrollLeft) / pageWidth)));
}

/** Pages that render their chat: the one shown and its neighbors, so a swipe lands on a live lane. */
export function isPageMounted(index: number, current: number): boolean {
  return Math.abs(index - current) <= 1;
}

/** How far a pull must travel, in px, to open or dismiss the plate sheet. */
const PLATE_PULL_COMMIT_PX = 48;

/** Whether a vertical pull of `deltaY` px (down is positive) commits in `direction`. */
export function pullCommits(deltaY: number, direction: "down" | "up"): boolean {
  return (direction === "down" ? deltaY : -deltaY) >= PLATE_PULL_COMMIT_PX;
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

export type AssistantMessageItem = Extract<
  OrchestrationV2ProjectedTurnItem["item"],
  { readonly type: "assistant_message" }
>;

const FENCE = /^ {0,3}(`{3,}|~{3,})\s*([^\s`]*)/;
const TABLE_SEPARATOR = /^ {0,3}\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;

interface FencedBlock {
  readonly language: string;
  readonly body: string;
}

/** Each fenced block's language and body, and the lines outside any fence. */
function scanMarkdown(text: string): {
  readonly fences: ReadonlyArray<FencedBlock>;
  readonly proseLines: ReadonlyArray<string>;
} {
  const fences: FencedBlock[] = [];
  const proseLines: string[] = [];
  let open: { readonly marker: string; readonly language: string; lines: string[] } | null = null;
  for (const line of text.split("\n")) {
    const fence = FENCE.exec(line);
    if (open === null && fence) {
      open = { marker: fence[1]!, language: fence[2]!.toLowerCase(), lines: [] };
    } else if (open !== null) {
      if (fence && fence[1]!.startsWith(open.marker) && fence[2] === "") {
        fences.push({ language: open.language, body: open.lines.join("\n") });
        open = null;
      } else {
        open.lines.push(line);
      }
    } else {
      proseLines.push(line);
    }
  }
  // An unclosed fence (a reply still streaming) runs to the end of the text.
  if (open !== null) fences.push({ language: open.language, body: open.lines.join("\n") });
  return { fences, proseLines };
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
  return scanMarkdown(text).fences.some((fence) => fence.language === "email");
}

/** A message cut into prose and its ```email fences, in order; an email card renders each fence. */
export type EmailFenceSegment =
  | { readonly kind: "markdown"; readonly text: string; readonly line: number }
  | { readonly kind: "email"; readonly body: string; readonly line: number };

export function splitEmailFences(text: string): ReadonlyArray<EmailFenceSegment> {
  const segments: EmailFenceSegment[] = [];
  let prose: string[] = [];
  let proseLine = 0;
  let open: {
    readonly marker: string;
    readonly email: boolean;
    readonly line: number;
    lines: string[];
  } | null = null;
  const flushProse = (nextLine: number) => {
    if (prose.join("").trim().length > 0) {
      segments.push({ kind: "markdown", text: prose.join("\n"), line: proseLine });
    }
    prose = [];
    proseLine = nextLine;
  };
  text.split("\n").forEach((line, index) => {
    const fence = FENCE.exec(line);
    if (open === null) {
      if (fence) {
        open = {
          marker: fence[1]!,
          email: fence[2]!.toLowerCase() === "email",
          line: index,
          lines: [],
        };
        if (open.email) flushProse(index);
        else prose.push(line);
      } else {
        prose.push(line);
      }
      return;
    }
    const closes = fence !== null && fence[1]!.startsWith(open.marker) && fence[2] === "";
    if (open.email) {
      if (closes) {
        segments.push({ kind: "email", body: open.lines.join("\n"), line: open.line });
        open = null;
        proseLine = index + 1;
      } else {
        open.lines.push(line);
      }
    } else {
      prose.push(line);
      if (closes) open = null;
    }
  });
  // An unclosed fence (a reply still streaming) runs to the end of the text.
  const unclosed = open as {
    readonly email: boolean;
    readonly line: number;
    lines: string[];
  } | null;
  if (unclosed?.email) {
    segments.push({ kind: "email", body: unclosed.lines.join("\n"), line: unclosed.line });
  } else {
    flushProse(0);
  }
  return segments;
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
    if (kind === "plate" ? readSessionPlate(item.text) !== null : hasEmailFence(item.text))
      return item;
    if (newestReply === null) newestReply = item;
  }
  return kind === "item" ? newestReply : null;
}

const MARKDOWN_LINE_MARKERS = /^\s{0,3}(#{1,6}\s+|[-*+>]\s+|\d+[.)]\s+)+/;
const MARKDOWN_INLINE_MARKERS = /\*\*|__|`/g;

/**
 * One line that stands for a pinned card when it is collapsed: the email's subject when the
 * caller found one, else the first line of prose with its markdown markers and table pipes
 * taken out.
 */
export function pinnedCardSummary(text: string, emailSubject: string | null): string | null {
  const subject = emailSubject?.trim() ?? "";
  if (subject.length > 0) return subject;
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

/** A timeline cut to its last exchange: from the last user message on, minus hidden entries. */
export interface LastExchangeWindow<T> {
  readonly entries: ReadonlyArray<T>;
  /** Messages before the last exchange that the window leaves out. */
  readonly earlierCount: number;
}

/**
 * Keeps the entries from the last user message on, minus `hiddenIds`. Expanded, or with no
 * earlier message to leave out, it keeps every entry that is not hidden.
 */
export function windowLastExchange<T>(
  entries: ReadonlyArray<T>,
  options: {
    readonly id: (entry: T) => string;
    readonly isMessage: (entry: T) => boolean;
    readonly isUserMessage: (entry: T) => boolean;
    readonly hiddenIds: ReadonlySet<string>;
    readonly expanded: boolean;
  },
): LastExchangeWindow<T> {
  const visible =
    options.hiddenIds.size === 0
      ? entries
      : entries.filter((entry) => !options.hiddenIds.has(options.id(entry)));
  if (options.expanded) return { entries: visible, earlierCount: 0 };
  const start = visible.findLastIndex(options.isUserMessage);
  if (start <= 0) return { entries: visible, earlierCount: 0 };
  const earlierCount = visible.slice(0, start).filter(options.isMessage).length;
  if (earlierCount === 0) return { entries: visible, earlierCount: 0 };
  return { entries: visible.slice(start), earlierCount };
}

/** A fresh coordinator starts its reply with this when the live Plate has no items. */
const SESSION_PLATE_EMPTY_MARKER = "<!-- t3:plate-empty -->";

/**
 * The first message of a fresh Atlas session: the usual start prompt, plus the instruction to
 * publish only the current Plate while the open lanes of `sourceThreadId` stay put until the
 * client moves them.
 */
export function freshAtlasSessionPrompt(startPrompt: string, sourceThreadId: string): string {
  return (
    (startPrompt.trim() || "Start Atlas in Session mode.") +
    "\n\nLoad the current Atlas Plate. Read the existing open lanes tagged session:" +
    sourceThreadId +
    " so the Plate can mark work already open. T3 will move the lanes after your reply. " +
    "Publish the current Plate only. Do not start or change lanes or Atlas records. " +
    `If the live Plate is empty, start your reply with ${SESSION_PLATE_EMPTY_MARKER} and say so.`
  );
}

type FreshSessionSource = Pick<EnvironmentThreadShell, "archivedAt" | "deletedAt" | "runtime"> & {
  readonly source: { readonly tags?: ReadonlyArray<string> | undefined };
};

/**
 * Whether a coordinator can hand its open lanes to a fresh Atlas session: it must be a live,
 * tagged coordinator ("unavailable" otherwise) that is not working ("busy").
 */
export function freshAtlasSessionReadiness(
  coordinator: FreshSessionSource | null,
): "ready" | "busy" | "unavailable" {
  if (
    coordinator === null ||
    coordinator.archivedAt !== null ||
    coordinator.deletedAt !== null ||
    coordinator.source.tags?.includes(SESSION_COORDINATOR_TAG) !== true
  ) {
    return "unavailable";
  }
  return threadRuntimeIsActive(coordinator.runtime) ? "busy" : "ready";
}

/** The fresh coordinator's opening run has stopped, one way or another. */
export function freshAtlasSessionRunSettled(status: OrchestrationV2RunStatus | undefined): boolean {
  return (
    status !== undefined &&
    status !== "queued" &&
    status !== "preparing" &&
    status !== "starting" &&
    status !== "running"
  );
}

/** The fresh coordinator replied with a Plate, or said the live Plate is empty. */
export function freshAtlasSessionPlatePublished(
  items: ReadonlyArray<Pick<OrchestrationV2ProjectedTurnItem, "item">>,
): boolean {
  if (pickLaneArtifact(items, "plate") !== null) return true;
  return items.some(
    ({ item }) =>
      item.type === "assistant_message" &&
      item.phase !== "commentary" &&
      !item.delivery &&
      item.text.trimStart().startsWith(SESSION_PLATE_EMPTY_MARKER),
  );
}
