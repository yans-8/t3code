import { describe, expect, it } from "vite-plus/test";

import {
  applyThreadMenuLayout,
  resolveThreadMenuSlotOrder,
  touchThreadMenuLayout,
} from "./threadMenuLayout.ts";

const ids = (items: ReadonlyArray<{ readonly id: string }>) => items.map((item) => item.id);

describe("touchThreadMenuLayout", () => {
  it("leads with Archive, Move to folder and Snooze until the user picks an order", () => {
    const layout = touchThreadMenuLayout({ order: [], hidden: ["pin"] });
    expect(resolveThreadMenuSlotOrder(layout).slice(0, 3)).toEqual([
      "archive",
      "move-to-folder",
      "snooze",
    ]);
    expect(layout.hidden).toEqual(["pin"]);
  });

  it("keeps the user's own order", () => {
    expect(touchThreadMenuLayout({ order: ["rename"], hidden: [] }).order).toEqual(["rename"]);
    expect(touchThreadMenuLayout(undefined).order[0]).toBe("archive");
  });
});

describe("applyThreadMenuLayout on a flat touch menu", () => {
  const items = [
    { id: "copy-thread" },
    { id: "copy-thread-id" },
    { id: "settle" },
    { id: "snooze" },
    { id: "pin" },
    { id: "rename" },
    { id: "arrange" },
    { id: "archive" },
    { id: "delete" },
  ];

  it("orders direct copy items as the Copy slot and keeps unslotted items last", () => {
    expect(ids(applyThreadMenuLayout(items, touchThreadMenuLayout(undefined)))).toEqual([
      "archive",
      "snooze",
      "pin",
      "settle",
      "rename",
      "copy-thread",
      "copy-thread-id",
      "delete",
      "arrange",
    ]);
  });

  it("hides hidden slots, Archive and Delete included, but never Rename", () => {
    const laidOut = applyThreadMenuLayout(items, {
      order: [],
      hidden: ["copy", "pin", "archive", "delete", "rename"],
    });
    expect(ids(laidOut)).not.toContain("copy-thread");
    expect(ids(laidOut)).not.toContain("pin");
    expect(ids(laidOut)).not.toContain("archive");
    expect(ids(laidOut)).not.toContain("delete");
    expect(ids(laidOut)).toContain("rename");
  });
});
