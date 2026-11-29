import { describe, expect, it } from "vite-plus/test";

import { resolveActiveTouchTab } from "./touchTabBar.logic";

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
