import { describe, expect, it } from "vite-plus/test";

import { threadTabLabel, threadTabWordCount } from "./thread-tab-label";

describe("threadTabLabel", () => {
  it("keeps the emoji and the first word", () => {
    expect(threadTabLabel("🎙️ Dictation Controls", 1)).toBe("🎙️ Dictation");
    expect(threadTabLabel("📦 Packager Rate Review", 2)).toBe("📦 Packager Rate");
  });

  it("uses the first words of a title without an emoji", () => {
    expect(threadTabLabel("Menus for the weekend", 1)).toBe("Menus");
    expect(threadTabLabel("  Menus   for  the weekend ", 3)).toBe("Menus for the");
  });

  it("shows at least one word", () => {
    expect(threadTabLabel("Packager", 0)).toBe("Packager");
  });
});

describe("threadTabWordCount", () => {
  it("fits about one word on a narrow strip", () => {
    expect(threadTabWordCount(360)).toBe(1);
    expect(threadTabWordCount(600)).toBe(2);
    expect(threadTabWordCount(900)).toBe(3);
  });
});
