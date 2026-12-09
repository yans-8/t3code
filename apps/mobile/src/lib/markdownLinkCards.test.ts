import { describe, expect, it } from "vite-plus/test";

import { linkCardUrls, splitMarkdownLinkCards } from "./markdownLinkCards";

const split = (markdown: string) =>
  splitMarkdownLinkCards(markdown, linkCardUrls(markdown)).map((part) =>
    part.kind === "markdown" ? part.markdown.trim() : part.cards.map((card) => card.url),
  );

describe("splitMarkdownLinkCards", () => {
  it("puts cards under the paragraph that links them and keeps the inline link", () => {
    const deck = "https://docs.google.com/presentation/d/1AbC/edit";
    expect(split(`I made the [Q1 deck](${deck}) for you.\n\nAnything else?`)).toEqual([
      `I made the [Q1 deck](${deck}) for you.`,
      [deck],
      "Anything else?",
    ]);
  });

  it("replaces a paragraph that is only the link", () => {
    expect(split("Here it is:\n\nhttps://github.com/o/r/pull/12\n\nDone.")).toEqual([
      "Here it is:",
      ["https://github.com/o/r/pull/12"],
      "Done.",
    ]);
  });

  it("dedupes within a reply, caps at three and leaves code alone", () => {
    const markdown = [
      "See https://youtu.be/a and [again](https://youtu.be/a).",
      "`https://example.com/in-code` stays text.",
      "- https://notion.so/One\n- https://loom.com/share/two\n- https://example.com/four",
    ].join("\n\n");
    expect(split(markdown)).toEqual([
      "See https://youtu.be/a and [again](https://youtu.be/a).",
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
