import { describe, expect, it } from "vite-plus/test";

import {
  closeThreadTab,
  neighborThreadTab,
  openThreadTab,
  parseStoredThreadTabs,
  pruneOpenThreadTabs,
  resolveThreadTabSwipe,
} from "./openThreadTabs.ts";

describe("openThreadTab", () => {
  it("puts a newly opened thread at the left", () => {
    expect(openThreadTab(["b", "c"], "a")).toEqual(["a", "b", "c"]);
  });
  it("leaves a thread that already has a tab where it is", () => {
    const tabs = ["a", "b", "c"];
    expect(openThreadTab(tabs, "c")).toBe(tabs);
  });
  it("drops the oldest tab past the cap", () => {
    expect(openThreadTab(["a", "b", "c"], "d", 3)).toEqual(["d", "a", "b"]);
  });
});

describe("closeThreadTab", () => {
  it("closing a background tab keeps the open thread", () => {
    expect(closeThreadTab(["a", "b", "c"], "b", "a")).toEqual({ tabs: ["a", "c"], next: null });
  });
  it("closing the open tab moves to the one that slides into its place", () => {
    expect(closeThreadTab(["a", "b", "c"], "b", "b")).toEqual({ tabs: ["a", "c"], next: "c" });
  });
  it("closing the last open tab moves to the one before it", () => {
    expect(closeThreadTab(["a", "b", "c"], "c", "c")).toEqual({ tabs: ["a", "b"], next: "b" });
  });
  it("closing the only tab leaves nothing to show", () => {
    expect(closeThreadTab(["a"], "a", "a")).toEqual({ tabs: [], next: null });
  });
  it("ignores a key with no tab", () => {
    const tabs = ["a"];
    expect(closeThreadTab(tabs, "z", "a")).toEqual({ tabs, next: null });
  });
});

describe("neighborThreadTab", () => {
  it("finds the tab on either side", () => {
    expect(neighborThreadTab(["a", "b", "c"], "b", -1)).toBe("a");
    expect(neighborThreadTab(["a", "b", "c"], "b", 1)).toBe("c");
  });
  it("stops at the ends instead of wrapping", () => {
    expect(neighborThreadTab(["a", "b"], "a", -1)).toBeNull();
    expect(neighborThreadTab(["a", "b"], "b", 1)).toBeNull();
  });
  it("has no neighbor without an open tab", () => {
    expect(neighborThreadTab(["a"], null, 1)).toBeNull();
    expect(neighborThreadTab(["a"], "z", 1)).toBeNull();
  });
});

describe("resolveThreadTabSwipe", () => {
  it("a drag to the left asks for the tab on the right", () => {
    expect(resolveThreadTabSwipe(-80, 10)).toBe(1);
  });
  it("a drag to the right asks for the tab on the left", () => {
    expect(resolveThreadTabSwipe(80, -10)).toBe(-1);
  });
  it("ignores short and mostly vertical drags", () => {
    expect(resolveThreadTabSwipe(59, 0)).toBeNull();
    expect(resolveThreadTabSwipe(70, 90)).toBeNull();
  });
});

describe("parseStoredThreadTabs", () => {
  it("keeps strings once, up to the cap", () => {
    expect(parseStoredThreadTabs(["a", "a", 3, "", "b", "c"], 2)).toEqual(["a", "b"]);
  });
  it("reads anything else as no tabs", () => {
    expect(parseStoredThreadTabs(null)).toEqual([]);
    expect(parseStoredThreadTabs({ a: 1 })).toEqual([]);
  });
});

describe("pruneOpenThreadTabs", () => {
  it("drops confirmed archived or deleted keys while keeping unavailable and newly added tabs", () => {
    expect(
      pruneOpenThreadTabs(
        ["active", "offline-host", "deleted", "older-settled", "archived", "new-tab"],
        new Set(["deleted", "archived"]),
      ),
    ).toEqual(["active", "offline-host", "older-settled", "new-tab"]);
  });
  it("keeps the same array reference when no stored tab is known to be inactive", () => {
    const tabs = ["a", "b"];
    expect(pruneOpenThreadTabs(tabs, new Set(["c"]))).toBe(tabs);
  });
});
