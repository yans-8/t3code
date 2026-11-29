import { describe, expect, it } from "vite-plus/test";

import { formatTouchTabBadge, resolveActiveTouchTab } from "./touchTabBar.logic";

describe("resolveActiveTouchTab", () => {
  it("maps each tab's page", () => {
    expect(resolveActiveTouchTab({ pathname: "/", threadsSheetOpen: false })).toBe("needs-you");
    expect(resolveActiveTouchTab({ pathname: "/end-of-day", threadsSheetOpen: false })).toBe(
      "today",
    );
    expect(
      resolveActiveTouchTab({ pathname: "/session/env/thread", threadsSheetOpen: false }),
    ).toBe("session");
  });
  it("lights no tab on a thread", () => {
    expect(resolveActiveTouchTab({ pathname: "/env/thread", threadsSheetOpen: false })).toBeNull();
  });
  it("lights Threads while its sheet is open over any page", () => {
    expect(resolveActiveTouchTab({ pathname: "/", threadsSheetOpen: true })).toBe("threads");
  });
});

describe("formatTouchTabBadge", () => {
  it("hides at zero and caps at 9+", () => {
    expect(formatTouchTabBadge(0)).toBeNull();
    expect(formatTouchTabBadge(4)).toBe("4");
    expect(formatTouchTabBadge(12)).toBe("9+");
  });
});
