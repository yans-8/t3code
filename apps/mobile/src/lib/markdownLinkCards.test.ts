import { describe, expect, it } from "vite-plus/test";

import { linkCardUrls, splitMarkdownLinkCards } from "./markdownLinkCards";

const split = (markdown: string) =>
  splitMarkdownLinkCards(markdown, linkCardUrls(markdown)).map((part) =>
    part.kind === "markdown" ? part.markdown.trim() : part.cards.map((card) => card.url),
  );

describe("splitMarkdownLinkCards", () => {
  it("leaves a link inside a sentence inline, with no card", () => {
    const deck = "https://docs.google.com/presentation/d/1AbC/edit";
    const markdown = `I made the [Q1 deck](${deck}) for you.\n\nAnything else?`;
    expect(split(markdown)).toEqual([markdown]);
  });

  it("replaces a paragraph that is only the link", () => {
    expect(split("Here it is:\n\nhttps://github.com/o/r/pull/12\n\nDone.")).toEqual([
      "Here it is:",
      ["https://github.com/o/r/pull/12"],
      "Done.",
    ]);
  });

  it("cards standalone list links under their list, dedupes, caps at three, skips code", () => {
    const markdown = [
      "See https://youtu.be/a inline.",
      "[Again](https://youtu.be/a)",
      "`https://example.com/in-code` stays text.",
      "- https://notion.so/One\n- https://loom.com/share/two\n- https://example.com/four",
    ].join("\n\n");
    expect(split(markdown)).toEqual([
      "See https://youtu.be/a inline.",
      ["https://youtu.be/a"],
      `\`https://example.com/in-code\` stays text.\n\n- https://notion.so/One\n- https://loom.com/share/two\n- https://example.com/four`,
      ["https://notion.so/One", "https://loom.com/share/two"],
    ]);
  });

  it("returns the segment untouched when nothing qualifies", () => {
    const markdown = "No links, just [a file](/tmp/x.ts) and mail@example.com.";
    expect(splitMarkdownLinkCards(markdown, linkCardUrls(markdown))).toEqual([
      { kind: "markdown", offset: 0, markdown },
    ]);
  });
});
