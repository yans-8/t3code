import { describe, expect, it } from "vite-plus/test";

import { resolveThreadTitlePresentation, resolveThreadTitleText } from "./threadTitleIcon.ts";

describe("resolveThreadTitlePresentation", () => {
  it("uses the Mac's title subject and action detail consistently", () => {
    const title = "Review Atlas deal plans and email";
    const expected = {
      displayTitle: title,
      mark: { kind: "svg", subject: "deals", detailPath: "m15 19 2 2 4-4" },
    };
    expect(resolveThreadTitlePresentation(title)).toMatchObject(expected);
  });

  it("uses the saved emoji even when the title matches a topic illustration", () => {
    expect(resolveThreadTitlePresentation("🧰 Fix storage performance")).toMatchObject({
      displayTitle: "Fix storage performance",
      mark: { kind: "emoji", emoji: "🧰" },
    });
  });

  it("recognizes multicodepoint emoji and keeps the full symbol", () => {
    expect(resolveThreadTitlePresentation("👩🏽‍💻 Research")).toEqual({
      displayTitle: "Research",
      mark: { kind: "emoji", emoji: "👩🏽‍💻" },
    });
    expect(resolveThreadTitlePresentation("🇯🇵 Session")).toEqual({
      displayTitle: "Session",
      mark: { kind: "emoji", emoji: "🇯🇵" },
    });
    const england = "\u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}";
    expect(resolveThreadTitlePresentation(`${england} Session`)).toEqual({
      displayTitle: "Session",
      mark: { kind: "emoji", emoji: england },
    });
    expect(resolveThreadTitleText("🇯🇵 Session", {})).toBe("🇯🇵 Session");
  });

  it("keeps the existing emoji policy for plain-text headers", () => {
    for (const status of ["unchanged", "failed"] as const) {
      const provenance = { lastTitleRegeneration: { status } };
      expect(resolveThreadTitleText("📱 iPhone compatibility", provenance)).toBe(
        "iPhone compatibility",
      );
      expect(
        resolveThreadTitleText("📱 iPhone compatibility", { ...provenance, titleRenamed: true }),
      ).toBe("📱 iPhone compatibility");
    }
  });

  it("recognizes voice, mobile, and Atlas titles without a leading emoji", () => {
    for (const [title, subject] of [
      ["Voice sessions and dictation", "voice"],
      ["iPad split view", "panels"],
      ["iPhone compatibility", "mobile"],
      ["Start Atlas", "plate"],
    ] as const) {
      expect(resolveThreadTitlePresentation(title)).toMatchObject({
        displayTitle: title,
        mark: { kind: "svg", subject },
      });
    }
  });

  it("leaves unrecognized symbols and emoji-only titles intact", () => {
    for (const title of ["※ Archive", "🧠", "2️⃣ "]) {
      expect(resolveThreadTitlePresentation(title)).toMatchObject({
        displayTitle: title,
        mark: { kind: "svg", subject: "notes", detailPath: null },
      });
    }
  });
});
