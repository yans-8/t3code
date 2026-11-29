/** The message scrubber on the conversation's right edge: a tick per message the user sent. */
/** Threads with fewer of the user's messages scroll fine by hand; the rail stays hidden. */
export const SCRUBBER_MIN_MESSAGES = 4;
/** Finger travel that turns a tap on the rail into a drag. */
export const SCRUBBER_DRAG_THRESHOLD_PX = 4;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** Ticks sit evenly along the rail, the first at its top and the last at its bottom. */
export function scrubberTickTopPercent(index: number, count: number): number {
  return count <= 1 ? 0 : (clamp(index, 0, count - 1) / (count - 1)) * 100;
}

/** Where the finger sits along the rail, as a fractional message index. */
export function scrubberFractionalIndex(input: {
  readonly pointerY: number;
  readonly railTop: number;
  readonly railHeight: number;
  readonly count: number;
}): number {
  if (input.count <= 1 || input.railHeight <= 0) return 0;
  const ratio = clamp((input.pointerY - input.railTop) / input.railHeight, 0, 1);
  return ratio * (input.count - 1);
}

export function nearestScrubberIndex(fractional: number, count: number): number {
  return clamp(Math.round(fractional), 0, Math.max(0, count - 1));
}

/**
 * The scroll offset for a fractional index: between two messages the list moves in
 * proportion, so a drag flies through everything they hold.
 */
export function scrubberScrollOffset(
  fractional: number,
  positions: ReadonlyArray<number>,
): number | null {
  if (positions.length === 0) return null;
  const last = positions.length - 1;
  const lower = clamp(Math.floor(fractional), 0, last);
  const upper = Math.min(lower + 1, last);
  const from = positions[lower] ?? 0;
  const to = positions[upper] ?? from;
  return from + (to - from) * clamp(fractional - lower, 0, 1);
}
