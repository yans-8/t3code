import { describe, expect, it } from "vite-plus/test";
import { hitRadialAction, radialTargets } from "./threadRadialGeometry";

describe("phone radial menu", () => {
  const actions = ["Pin", "Move", "Rename", "More"];
  const insets = { top: 42, bottom: 54 };
  const cases = [230, 320, 430].flatMap((width) =>
    [
      { x: 81, y: 73 },
      { x: 80 + width - 1, y: 325 },
      { x: 80 + width / 2, y: 180 },
    ].map((origin) => ({ width, origin })),
  );
  it.each(cases)(
    "fits all choices and preserves release cancellation at width $width, origin $origin",
    ({ width, origin }) => {
      const bounds = { x: 80, y: 30, width, height: 350 };
      expect(hitRadialAction(origin, origin, bounds, actions, insets)).toBeNull();
      const targets = radialTargets(origin, bounds, actions, insets);
      for (const target of targets) {
        expect(target.x - target.width / 2).toBeGreaterThanOrEqual(0);
        expect(target.x + target.width / 2).toBeLessThanOrEqual(width);
        expect(target.y - target.height / 2).toBeGreaterThanOrEqual(insets.top);
        expect(target.y + target.height / 2).toBeLessThanOrEqual(bounds.height - insets.bottom);
        const point = { x: target.x + bounds.x, y: target.y + bounds.y };
        expect(hitRadialAction(origin, point, bounds, actions, insets)).toBe(target.action);
        const clearance = Math.hypot(
          Math.max(0, Math.abs(point.x - origin.x) - target.width / 2),
          Math.max(0, Math.abs(point.y - origin.y) - target.height / 2),
        );
        expect(clearance).toBeGreaterThanOrEqual(76);
      }
    },
  );
});
