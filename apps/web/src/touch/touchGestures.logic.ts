/** Touch gestures shared by thread rows and messages. No gesture ever approves or sends. */

/** How long a still press takes to become a long-press. */
export const LONG_PRESS_MS = 450;
/** A press that travels farther than this is a scroll or swipe, not a long-press. */
export const LONG_PRESS_MOVE_TOLERANCE_PX = 10;
/** A row swipe picks its direction once the finger has moved this far. */
const SWIPE_AXIS_LOCK_PX = 8;
/** Width of one revealed swipe action. */
export const SWIPE_ACTION_WIDTH_PX = 76;
/** Releasing a right swipe past this share of the row's width runs the action at once. */
const SWIPE_FULL_FRACTION = 0.6;

export interface GesturePoint {
  readonly x: number;
  readonly y: number;
}

export function movedBeyond(start: GesturePoint, point: GesturePoint, tolerancePx: number) {
  return Math.hypot(point.x - start.x, point.y - start.y) > tolerancePx;
}

export type SwipeAxis = "horizontal" | "vertical";

/** Null until the finger has moved far enough to tell a swipe from a scroll. */
export function resolveSwipeAxis(
  start: GesturePoint,
  point: GesturePoint,
  lockPx = SWIPE_AXIS_LOCK_PX,
): SwipeAxis | null {
  const dx = Math.abs(point.x - start.x);
  const dy = Math.abs(point.y - start.y);
  if (Math.max(dx, dy) < lockPx) return null;
  return dx > dy ? "horizontal" : "vertical";
}

export interface SwipeBounds {
  /** Width of the action a right swipe reveals; 0 when that side has none. */
  readonly leadingWidth: number;
  /** Width of the actions a left swipe reveals; 0 when that side has none. */
  readonly trailingWidth: number;
  readonly rowWidth: number;
}

/**
 * The row's offset while dragging. Positive reveals the leading action and follows the finger
 * to a full swipe; negative reveals the trailing actions and resists past them.
 */
export function resolveSwipeOffset(raw: number, bounds: SwipeBounds): number {
  if (raw > 0) return bounds.leadingWidth === 0 ? 0 : Math.min(raw, bounds.rowWidth);
  if (raw === 0 || bounds.trailingWidth === 0) return 0;
  const overshoot = -raw - bounds.trailingWidth;
  return overshoot <= 0 ? raw : -(bounds.trailingWidth + overshoot / 4);
}

export type SwipeRelease = "full" | "leading" | "trailing" | "closed";

export function resolveSwipeRelease(offset: number, bounds: SwipeBounds): SwipeRelease {
  if (offset > 0) {
    if (offset >= bounds.rowWidth * SWIPE_FULL_FRACTION) return "full";
    return offset >= bounds.leadingWidth / 2 ? "leading" : "closed";
  }
  if (offset < 0) return -offset >= bounds.trailingWidth / 2 ? "trailing" : "closed";
  return "closed";
}

export function restingSwipeOffset(release: SwipeRelease, bounds: SwipeBounds): number {
  switch (release) {
    case "full":
      return bounds.rowWidth;
    case "leading":
      return bounds.leadingWidth;
    case "trailing":
      return -bounds.trailingWidth;
    case "closed":
      return 0;
  }
}
