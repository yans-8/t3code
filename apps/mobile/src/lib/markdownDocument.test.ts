import { describe, expect, it } from "vite-plus/test";

import { ENRICHED_INLINE_FILE_LINK_REGEX } from "./enrichedLinkPresentation";
import {
  markdownForNativeRendering,
  parseMarkdownDocument,
  chatTableRowQuote,
  splitChatTables,
  withReferenceDefinitions,
} from "./markdownDocument";

const BOM = "\uFEFF";
const render = (markdown: string) =>
  markdownForNativeRendering(markdown, ENRICHED_INLINE_FILE_LINK_REGEX);

describe("bare URLs next to CJK text", () => {
  it.each([
    [
      "参考链接：https://github.com/pingdotgg/t3code",
      "参考链接：<https://github.com/pingdotgg/t3code>",
    ],
    [
      "详见 https://github.com/pingdotgg/t3code，这里有说明",
      "详见 <https://github.com/pingdotgg/t3code>，这里有说明",
    ],
  ])("are wrapped for the native renderer: %s", (markdown, expected) => {
    expect(render(markdown)).toBe(expected);
  });

  it.each(["Control: see https://github.com/pingdotgg/t3code here", "参考：<https://example.com>"])(
    "are left alone when md4c already decides them: %s",
    (markdown) => {
      expect(render(markdown)).toBe(markdown);
    },
  );
});

describe("iPhone chat tables", () => {
  it("keeps original grids and extracts inline Markdown from existing replies", () => {
    const grid = [
      "| Category | Apps | Why |",
      "| --- | --- | --- |",
      "| Browsing | Firefox\\|Chrome | [Read more][details] |",
      "| Playback | `VLC\\|IINA` |",
    ].join("\r\n");
    const intro = "The 21 I’d remove\r\n";
    const outro = "\r\n\r\n[details]: https://example.com";
    expect(splitChatTables(BOM + intro + grid + outro)).toEqual([
      { kind: "markdown", offset: 0, markdown: intro },
      {
        kind: "table",
        offset: intro.length,
        markdown: grid,
        headers: ["Category", "Apps", "Why"],
        visibleRows: [
          ["Browsing", "Firefox|Chrome", "Read more"],
          ["Playback", "VLC|IINA"],
        ],
        rows: [
          ["Browsing", "Firefox\\|Chrome", "[Read more][details]"],
          ["Playback", "`VLC|IINA`"],
        ],
      },
      { kind: "markdown", offset: intro.length + grid.length, markdown: outro },
    ]);
  });

  it("quotes one table row by its visible text, skipping empty cells", () => {
    const blocks = splitChatTables(
      [
        "| Deal | Status | Next |",
        "| --- | --- | --- |",
        "| [Lola](https://example.com) | `waiting` |  |",
        "|  |  |  |",
      ].join("\n"),
    );
    const table = blocks?.find((block) => block.kind === "table");
    if (table?.kind !== "table") throw new Error("expected a table");
    expect(chatTableRowQuote(table, 0)).toBe("> Deal: Lola · Status: waiting\n\n");
    expect(chatTableRowQuote(table, 1)).toBeNull();
    expect(chatTableRowQuote(table, 5)).toBeNull();
  });

  it("leaves fenced examples and streaming headers without rows alone", () => {
    const header = "| App | Size |\n| --- | --- |";
    expect(splitChatTables(header)).toBeNull();
    // An unfinished custom table is not laid out with an unstable grid; it
    // appears once its block is complete, including at the end of a reply.
    const grid = `${header}\n| VLC | 141 MB |`;
    const intro = "Before\n\n";
    expect(splitChatTables(intro + grid, true)).toEqual([
      { kind: "markdown", offset: 0, markdown: intro },
    ]);
    expect(splitChatTables(grid, true)).toEqual([]);
    expect(splitChatTables(grid + "\n", true)).toEqual([]);
    expect(splitChatTables(grid.replaceAll("\n", "\r\n") + "\r\n", true)).toEqual([]);
    expect(splitChatTables(grid + "\n\n", true)).toEqual(splitChatTables(grid + "\n\n"));
    expect(splitChatTables(grid)).toHaveLength(1);
    expect(splitChatTables(grid + "\n\nAfter", true)).toEqual(splitChatTables(grid + "\n\nAfter"));
    expect(splitChatTables(`~~~md\n${header}\n| VLC | 141 MB |\n~~~`)).toBeNull();
  });

  it.each([
    "> 5",
    "---",
    "_ _ _",
    "1. First",
    "4) Next",
    "- Item",
    "# Phase",
    "```sh",
    "~~~example~~",
    "[reference]: https://example.com",
    "> **strong** and [details][reference] and `a\\|b`",
  ])("preserves %s as table cell content when stacked", (value) => {
    const definitions = ["[reference]: https://example.com"];
    const grid = `| Before | Value |\n| --- | --- |\n| Count | ${value} |`;
    const source = withReferenceDefinitions(grid, definitions);
    const table = parseMarkdownDocument(source).children.find((node) => node.type === "table")!;
    const expected = table.children[1]!.children[1]!.children;
    const block = splitChatTables(source)?.find((node) => node.kind === "table");
    expect(block?.markdown).toBe(grid);
    const stacked = parseMarkdownDocument(
      withReferenceDefinitions(block!.rows[0]![1]!, definitions),
    ).children.filter((node) => node.type !== "definition");
    expect(stacked.map((node) => node.type)).toEqual(["paragraph"]);
    const inlineContent = (nodes: unknown) =>
      JSON.parse(JSON.stringify(nodes, (key, value) => (key === "position" ? undefined : value)));
    expect(inlineContent(stacked[0]?.type === "paragraph" && stacked[0].children)).toEqual(
      inlineContent(expected),
    );
  });
});
