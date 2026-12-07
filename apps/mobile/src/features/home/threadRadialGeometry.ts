export type Point = { x: number; y: number };
export type Bounds = Point & { width: number; height: number };
type Insets = { top: number; bottom: number };

// Keep the labels outside the finger's footprint. A centered cross is preferred;
// near an edge, rotate it or fan the choices into the available space instead.
export const RADIAL_DRAG_CLEARANCE = 170;
const MIN_FINGER_CLEARANCE = 76;

export function radialTargets<T>(
  origin: Point,
  bounds: Bounds,
  actions: readonly T[],
  insets: Insets,
) {
  const count = Math.min(4, actions.length);
  if (!count) return [];
  const width = Math.min(76, Math.max(24, Math.floor((bounds.width - 24) / 3)));
  const usableHeight = bounds.height - insets.top - insets.bottom;
  const height = Math.min(44, Math.max(24, Math.floor((usableHeight - 16) / 3)));
  const touch = { x: origin.x - bounds.x, y: origin.y - bounds.y };
  const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));
  const clearance = (point: Point) =>
    Math.hypot(
      Math.max(0, Math.abs(point.x - touch.x) - width / 2),
      Math.max(0, Math.abs(point.y - touch.y) - height / 2),
    );
  const fits = (points: Point[]) =>
    points.every((point, index) =>
      points
        .slice(0, index)
        .every(
          (other) =>
            Math.abs(point.x - other.x) >= width + 6 || Math.abs(point.y - other.y) >= height + 6,
        ),
    );
  let best: Point[] = [];
  let bestClearance = -1;
  const consider = (points: Point[]) => {
    if (!fits(points)) return false;
    const distance = Math.min(...points.map(clearance));
    if (distance > bestClearance) {
      best = points;
      bestClearance = distance;
    }
    return distance >= MIN_FINGER_CLEARANCE;
  };
  // Prefer a 132pt radius; try a larger ring or an inward fan on constrained screens.
  search: for (const radius of [132, 160, 196, 232, 268]) {
    for (const step of [90, 60, 40, 30, 22.5]) {
      for (let rotation = 0; rotation < 360; rotation += 22.5) {
        const points = Array.from({ length: count }, (_, index) => {
          const angle = ((-90 + rotation + index * step) * Math.PI) / 180;
          return {
            x: clamp(
              Math.round(touch.x + Math.cos(angle) * radius),
              width / 2,
              bounds.width - width / 2,
            ),
            y: clamp(
              Math.round(touch.y + Math.sin(angle) * radius),
              insets.top + height / 2,
              bounds.height - insets.bottom - height / 2,
            ),
          };
        });
        if (consider(points)) break search;
      }
    }
  }
  // A tiny viewport may not fit an arc. Retain every action in a compact cross.
  if (!best.length) {
    const dx = width + 6;
    const dy = height + 8;
    const x = clamp(touch.x, dx + width / 2, bounds.width - dx - width / 2);
    const y = clamp(
      touch.y,
      insets.top + dy + height / 2,
      bounds.height - insets.bottom - dy - height / 2,
    );
    best = [
      { x, y: y - dy },
      { x: x + dx, y },
      { x, y: y + dy },
      { x: x - dx, y },
    ].slice(0, count);
  }
  return actions
    .slice(0, count)
    .map((action, index) => ({ action, ...best[index]!, width, height }));
}

export function hitRadialAction<T>(
  origin: Point,
  point: Point,
  bounds: Bounds,
  actions: readonly T[],
  insets: Insets,
  targets = radialTargets(origin, bounds, actions, insets),
): T | null {
  if (Math.hypot(point.x - origin.x, point.y - origin.y) < 24) return null;
  const x = point.x - bounds.x;
  const y = point.y - bounds.y;
  return (
    targets.find(
      (target) =>
        Math.abs(target.x - x) <= target.width / 2 && Math.abs(target.y - y) <= target.height / 2,
    )?.action ?? null
  );
}
