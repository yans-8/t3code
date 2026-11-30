import { readDeviceMark, writeDeviceMark } from "./deviceMarks";

export function readThreadReadingMark(threadKey: string) {
  const raw = readDeviceMark("thread.passage:" + threadKey);
  if (
    !raw ||
    typeof raw !== "object" ||
    !("row" in raw) ||
    typeof raw.row !== "string" ||
    !("inset" in raw) ||
    typeof raw.inset !== "number" ||
    !Number.isFinite(raw.inset)
  )
    return null;
  return {
    row: raw.row,
    inset: raw.inset,
    through: "through" in raw && typeof raw.through === "string" ? raw.through : null,
  };
}

export function rememberThreadReadingMark(
  threadKey: string,
  state: {
    readonly data: ReadonlyArray<{ readonly id: string; readonly type?: string }>;
    readonly start: number;
    readonly scroll: number;
    readonly isAtEnd: boolean;
    readonly positionByKey: (key: string) => number | undefined;
  },
) {
  const previous = readThreadReadingMark(threadKey);
  if (state.isAtEnd) {
    if (previous) writeDeviceMark("thread.passage:" + threadKey, null);
    return;
  }
  const row = state.data[state.start]?.id;
  const y = row === undefined ? undefined : state.positionByKey(row);
  if (row === undefined || y === undefined) return;
  const inset = state.scroll - y;
  if (previous?.row === row && previous.inset === inset) return;
  // Synthetic rows have no server entry ID. A nearby earlier message loads the same history page.
  let through: string | null = null;
  for (let i = state.start; i >= 0; i--) {
    const entry = state.data[i];
    if (entry?.type === "message") {
      through = entry.id;
      break;
    }
  }
  writeDeviceMark("thread.passage:" + threadKey, { row, inset, through });
}

export function readExpandedKeys(threadKey: string, kind: string): string[] {
  const raw = readDeviceMark("thread.fold:" + kind + ":" + threadKey);
  return Array.isArray(raw)
    ? raw.filter((value): value is string => typeof value === "string")
    : [];
}

export function rememberExpandedKeys(threadKey: string, kind: string, ids: string[]) {
  const previous = readExpandedKeys(threadKey, kind);
  if (ids.length === previous.length && ids.every((id, i) => id === previous[i])) return;
  writeDeviceMark("thread.fold:" + kind + ":" + threadKey, ids.length ? ids : null);
}
