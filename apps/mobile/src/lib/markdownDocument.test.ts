import { describe, expect, it } from "vite-plus/test";

import { ENRICHED_INLINE_FILE_LINK_REGEX } from "./enrichedLinkPresentation";
import {
  markdownForNativeRendering,
  markdownWithFileEmbeds,
  markdownWithTextDirection,
  parseMarkdownDocument,
  chatTableRowQuote,
  splitChatTables,
  withReferenceDefinitions,
} from "./markdownDocument";

const BOM = "\uFEFF";
const render = (markdown: string) =>
  markdownForNativeRendering(markdown, ENRICHED_INLINE_FILE_LINK_REGEX);
const embed = (markdown: string) =>
  markdownWithFileEmbeds(markdown, (href) => (href.endsWith(".pdf") ? "report.pdf" : null))
    .markdown;

describe("a leading byte-order mark", () => {
  it.each([
    ["HTML links", render, 'Hello <a href="https://example.com">world</a>!'],
    ["HTML link labels", render, '<a href="https://example.com">a[b]</a>'],
    ["HTML links after a bang", render, '!<a href="https://example.com">world</a>'],
    ["inline file links", render, "See `src/app.ts` now"],
    ["prose file paths", render, "See /tmp/notes.md"],
    ["table breaks", render, "Intro\n| a | b |\n| - | - |\n| 1 | 2 |"],
    ["Windows path destinations", render, "Open [app](C:\\work\\app.ts) now"],
    ["angled Windows path destinations", render, "Open [app](<C:\\work\\app.ts>) now"],
    ["image paragraphs", render, "Caption\n![shot](https://example.com/a.png)"],
    ["file embeds", embed, "See ![doc](files/report.pdf) now"],
    ["text direction", markdownWithTextDirection, "Hello مرحبا بالعالم كيف حالك\n\nOK مرحبا بكم"],
  ])("leaves %s where they are", (_name, transform, markdown) => {
    expect(transform(markdown)).not.toBe(markdown);
    expect(transform(`${BOM}${markdown}`)).toBe(`${BOM}${transform(markdown)}`);
  });

  it("is kept when the rewrite ends in a second table-break pass", () => {
    const markdown = "Intro text\n| a | c |\n|---|---|\n| `./a\\|b.ts` | b |";
    expect(render(markdown)).toBe(
      "Intro text\n\n| a | c |\n|---|---|\n| [./a|b.ts](<./a|b.ts>) | b |",
    );
    expect(render(`${BOM}${markdown}`)).toBe(`${BOM}${render(markdown)}`);
  });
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
