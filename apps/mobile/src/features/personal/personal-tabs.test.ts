import { describe, expect, it } from "vite-plus/test";

import { personalTabOrder, resolvePersonalSelectedTab } from "./personal-tabs";

describe("personal tabs", () => {
  it("shows Needs you first on the phone and leaves it to the sidebar beside a column", () => {
    expect(personalTabOrder(false)).toEqual(["needsYou", "threads", "session", "today", "usage"]);
    expect(personalTabOrder(true)).toEqual(["threads", "session", "today", "usage"]);
  });

  it("shows Threads for Needs you beside a column, and the first tab for an unlisted one", () => {
    expect(resolvePersonalSelectedTab("needsYou", false)).toBe("needsYou");
    expect(resolvePersonalSelectedTab("needsYou", true)).toBe("threads");
    expect(resolvePersonalSelectedTab("today", true)).toBe("today");
    expect(resolvePersonalSelectedTab("pullRequests", false)).toBe("needsYou");
    expect(resolvePersonalSelectedTab("usage", true)).toBe("usage");
  });
});
