import type {
  LanePagerPosition,
  SessionLaneSource,
} from "@t3tools/client-runtime/personal/session-mode";
import { readDeviceMark, writeDeviceMark } from "../../threads/personal/deviceMarks";

export interface SessionReadingPosition {
  readonly offset: number;
  readonly followingEnd: boolean;
  readonly expanded: boolean;
  readonly anchor?: { readonly id: string; readonly inset: number };
}

export type SessionView = "pinned" | "conversation";

export function readSessionView(key: string): SessionView {
  return readDeviceMark("session.view:" + key) === "conversation" ? "conversation" : "pinned";
}

export function saveSessionView(key: string, view: SessionView) {
  writeDeviceMark("session.view:" + key, view);
}

export function readPinnedOffset(key: string, messageId: string): number {
  const mark = readDeviceMark("session.pin:" + key);
  return mark &&
    typeof mark === "object" &&
    "id" in mark &&
    mark.id === messageId &&
    "offset" in mark &&
    typeof mark.offset === "number" &&
    Number.isFinite(mark.offset)
    ? Math.max(0, mark.offset)
    : 0;
}

export function savePinnedOffset(key: string, messageId: string, offset: number) {
  writeDeviceMark("session.pin:" + key, { id: messageId, offset });
}

export function lanePosition(coordinator: string, source: SessionLaneSource): LanePagerPosition {
  const value = readDeviceMark("session.lane:" + JSON.stringify([coordinator, source]));
  return value &&
    typeof value === "object" &&
    "key" in value &&
    typeof value.key === "string" &&
    "index" in value &&
    typeof value.index === "number"
    ? { key: value.key, index: value.index }
    : { key: null, index: 0 };
}

export function saveLanePosition(
  coordinator: string,
  source: SessionLaneSource,
  position: LanePagerPosition,
) {
  writeDeviceMark("session.lane:" + JSON.stringify([coordinator, source]), position);
}

export function readSessionPassage(key: string): SessionReadingPosition | null {
  const value = readDeviceMark("session.read:" + key);
  if (
    !value ||
    typeof value !== "object" ||
    !("offset" in value) ||
    typeof value.offset !== "number" ||
    !("expanded" in value) ||
    typeof value.expanded !== "boolean" ||
    !("followingEnd" in value) ||
    typeof value.followingEnd !== "boolean"
  )
    return null;
  const anchor = "anchor" in value ? value.anchor : null;
  return {
    offset: value.offset,
    followingEnd: value.followingEnd,
    expanded: value.expanded,
    ...(anchor &&
    typeof anchor === "object" &&
    "id" in anchor &&
    typeof anchor.id === "string" &&
    "inset" in anchor &&
    typeof anchor.inset === "number"
      ? { anchor: { id: anchor.id, inset: anchor.inset } }
      : {}),
  };
}

export function saveSessionPassage(key: string, value: SessionReadingPosition) {
  writeDeviceMark("session.read:" + key, value);
}

export function visibleSessionAnchor(
  rows: ReadonlyMap<string, { y: number; height: number }>,
  offset: number,
) {
  let next: { id: string; inset: number } | undefined;
  for (const [id, row] of rows) {
    const inset = offset - row.y;
    if (inset >= 0 && inset < row.height) return { id, inset };
    if (inset < 0 && (!next || inset > next.inset)) next = { id, inset };
  }
  return next;
}

export function restoredSessionOffset(row: { y: number; height: number }, inset: number): number {
  return Math.max(0, row.y + Math.min(inset, Math.max(0, row.height - 1)));
}
