import { describe, expect, it } from "vite-plus/test";

import { starredJumpTargets } from "./starredMessages";

const message = (id: string, role: "user" | "assistant", text: string) => ({
  type: "message",
  id,
  message: { id, role, text },
});

describe("starredJumpTargets", () => {
  it("lists starred messages in feed order, with unloaded stars first", () => {
    const feed = [
      message("m1", "user", "Plan the **Venus** rollout"),
      { type: "activity-group", id: "m2" },
      message("m3", "assistant", "## Summary\n\n- [Lola](https://example.com) is `waiting`"),
      message("m4", "user", "unstarred"),
    ];
    expect(starredJumpTargets(feed, new Set(["m3", "gone", "m1", "m2"]))).toEqual([
      { messageId: "gone", role: null, preview: null },
      { messageId: "m2", role: null, preview: null },
      { messageId: "m1", role: "user", preview: "Plan the Venus rollout" },
      { messageId: "m3", role: "assistant", preview: "Summary Lola is waiting" },
    ]);
  });

  it("returns nothing without stars and shortens long previews", () => {
    expect(starredJumpTargets([message("m1", "user", "hi")], new Set())).toEqual([]);
    const [target] = starredJumpTargets(
      [message("m1", "user", "word ".repeat(40))],
      new Set(["m1"]),
    );
    expect(target?.preview?.length).toBeLessThanOrEqual(80);
    expect(target?.preview?.endsWith("…")).toBe(true);
  });
});
