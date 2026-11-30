import { describe, expect, it } from "vite-plus/test";

import { resolveThreadTitlePresentation } from "./threadTitleIcon.ts";

describe("resolveThreadTitlePresentation", () => {
  it("uses the Mac's title subject and action detail consistently", () => {
    const title = "Review Atlas deal plans and email";
    const expected = {
      displayTitle: title,
      mark: { kind: "svg", subject: "deals", detailPath: "m15 19 2 2 4-4" },
    };
    expect(resolveThreadTitlePresentation(title, {})).toMatchObject(expected);
    expect(resolveThreadTitlePresentation(title, {})).toEqual(
      resolveThreadTitlePresentation(title, { lastTitleRegeneration: { status: "renamed" } }),
    );
  });

  it("replaces a generated emoji with an SVG once regeneration renamed the title", () => {
    expect(
      resolveThreadTitlePresentation("🧰 Fix storage performance", {
        lastTitleRegeneration: { status: "renamed" },
      }),
    ).toMatchObject({
      displayTitle: "Fix storage performance",
      mark: { kind: "svg", subject: "speed", detailPath: "M15 19h6m-3-3v6" },
    });
  });

  it("preserves an explicitly chosen emoji and a legacy emoji with unclear provenance", () => {
    expect(
      resolveThreadTitlePresentation("👩🏽‍💻 Research", {
        titleRenamed: true,
        lastTitleRegeneration: { status: "renamed" },
      }),
    ).toEqual({ displayTitle: "Research", mark: { kind: "emoji", emoji: "👩🏽‍💻" } });
    for (const provenance of [
      {},
      { lastTitleRegeneration: { status: "unchanged" } },
      { lastTitleRegeneration: { status: "failed" } },
    ] as const) {
      expect(resolveThreadTitlePresentation("🇯🇵 Session", provenance)).toEqual({
        displayTitle: "Session",
        mark: { kind: "emoji", emoji: "🇯🇵" },
      });
    }
  });

  it("recognizes voice, mobile, and Atlas titles without a leading emoji", () => {
    for (const [title, subject] of [
      ["Voice sessions and dictation", "voice"],
      ["iPad split view", "panels"],
      ["iPhone compatibility", "mobile"],
      ["Start Atlas", "plate"],
    ] as const) {
      expect(resolveThreadTitlePresentation(title, {})).toMatchObject({
        displayTitle: title,
        mark: { kind: "svg", subject },
      });
    }
  });

  it("leaves unrecognized symbols and emoji-only titles intact", () => {
    for (const title of ["※ Archive", "🧠", "2️⃣ "]) {
      expect(resolveThreadTitlePresentation(title, {})).toMatchObject({
        displayTitle: title,
        mark: { kind: "svg", subject: "notes", detailPath: null },
      });
    }
  });
});
