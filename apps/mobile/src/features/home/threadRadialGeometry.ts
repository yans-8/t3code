export type Point = { x: number; y: number };
export type Bounds = Point & { width: number; height: number };
type Insets = { top: number; bottom: number };

// Fit the entire four-way cross in the visible list, including the top and bottom bars.
export function radialTargets<T>(
  origin: Point,
  bounds: Bounds,
  actions: readonly T[],
  insets: Insets,
) {
  const width = Math.min(76, Math.max(24, Math.floor((bounds.width - 24) / 3)));
  const usableHeight = bounds.height - insets.top - insets.bottom;
  const height = Math.min(44, Math.max(24, Math.floor((usableHeight - 16) / 3)));
  const dx = width + 6;
  const dy = height + 8;
  const x = Math.max(dx + width / 2, Math.min(bounds.width - dx - width / 2, origin.x - bounds.x));
  const y = Math.max(
    insets.top + dy + height / 2,
    Math.min(bounds.height - insets.bottom - dy - height / 2, origin.y - bounds.y),
  );
  const offsets = [
    { x: 0, y: -dy },
    { x: dx, y: 0 },
    { x: 0, y: dy },
    { x: -dx, y: 0 },
  ];
  return actions.slice(0, 4).map((action, index) => ({
    action,
    x: x + offsets[index]!.x,
    y: y + offsets[index]!.y,
    width,
    height,
  }));
}

export function hitRadialAction<T>(
  origin: Point,
  point: Point,
  bounds: Bounds,
  actions: readonly T[],
  insets: Insets,
): T | null {
  if (Math.hypot(point.x - origin.x, point.y - origin.y) < 24) return null;
  const x = point.x - bounds.x;
  const y = point.y - bounds.y;
  return (
    radialTargets(origin, bounds, actions, insets).find(
      (target) =>
        Math.abs(target.x - x) <= target.width / 2 && Math.abs(target.y - y) <= target.height / 2,
    )?.action ?? null
  );
}
