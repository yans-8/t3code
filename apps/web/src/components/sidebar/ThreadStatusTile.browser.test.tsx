import { describe, expect, it } from "vite-plus/test";

import "~/index.css";

import { render } from "../../../test/render";
import { ThreadStatusTile } from "./ThreadStatusTile";

describe("ThreadStatusTile", () => {
  it("turns a gray arc for Waiting, slower than Working's", async () => {
    await using screen = await render(
      <div>
        <ThreadStatusTile title="Working thread" state="running" />
        <ThreadStatusTile title="Waiting thread" state="waiting" />
      </div>,
    );
    const ring = (state: string) =>
      screen.container.querySelector<SVGElement>(
        `[data-thread-tile-state=${state}] [data-thread-tile-ring]`,
      )!;
    const working = getComputedStyle(ring("running"));
    const waiting = getComputedStyle(ring("waiting"));
    expect(waiting.animationName).toBe(working.animationName);
    expect(waiting.animationName).not.toBe("none");
    expect(Number.parseFloat(waiting.animationDuration)).toBeGreaterThan(
      Number.parseFloat(working.animationDuration),
    );
    expect(waiting.color).not.toBe(working.color);
    expect(
      ring("waiting").querySelector("[data-thread-tile-arc]")?.getAttribute("stroke-dasharray"),
    ).toBe(
      ring("running").querySelector("[data-thread-tile-arc]")?.getAttribute("stroke-dasharray"),
    );
  });
});
