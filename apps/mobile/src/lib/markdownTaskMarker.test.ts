import { describe, expect, it } from "vite-plus/test";
import { splitMarkdown, withMarkdownDefinitions } from "@t3tools/shared/markdownChunks";
import { maskMarkdownFrontmatter } from "@t3tools/shared/markdownFrontmatter";
import { setMarkdownTaskChecked } from "@t3tools/shared/markdownTaskEdits";
import {
  markdownReferenceDefinitions,
  splitChatTables,
  withReferenceDefinitions,
} from "./markdownDocument";
import { nativeTaskMarkerOffset } from "./markdownTaskMarker";

describe("Markdown reader checkboxes", () => {
  it("maps a tap after a table and in a later chunk to exactly the authored marker", () => {
    const original =
      "\uFEFF---\r\ntitle: Example\r\n---\r\n# First\r\n- [ ] Same\r\n\r\n## Second\r\n- [ ] Same\r\n\r\n| Name | Value |\r\n| --- | --- |\r\n| A | B |\r\n\r\n- [ ] Same [link][ref]\r\n\r\n[ref]: https://example.com\r\n";
    const { chunks, definitions } = splitMarkdown(maskMarkdownFrontmatter(original), undefined, {
      splitAtHeadings: true,
    });
    const index = chunks.findIndex((chunk) => chunk.text.includes("| Name | Value |"));
    expect(index).toBeGreaterThan(0);
    const chunk = chunks[index]!;
    const offset = chunks
      .slice(0, index)
      .reduce((total, chunk) => total + chunk.text.length + 1, 0);
    const rendered = withMarkdownDefinitions(chunk.text, definitions);
    const prose = splitChatTables(rendered)?.at(-1);
    expect(prose?.kind).toBe("markdown");
    if (prose?.kind !== "markdown") throw new Error("Missing prose after table");
    const block = withReferenceDefinitions(prose.markdown, markdownReferenceDefinitions(rendered));
    const local = nativeTaskMarkerOffset(
      block,
      { index: 0, text: "Same link", checked: true },
      prose.offset,
      block.length - prose.markdown.length,
    );
    expect(local).not.toBeNull();
    const marker = offset + local! - (rendered.length - chunk.text.length);
    expect(marker).toBe(original.lastIndexOf("[ ]"));
    expect(setMarkdownTaskChecked(original, marker, true)).toBe(
      original.replace("- [ ] Same [link]", "- [x] Same [link]"),
    );
  });
  it("handles a BOM and rejects mismatched text or pre-tap state", () => {
    const markdown = "\uFEFF- [x] Task";
    expect(nativeTaskMarkerOffset(markdown, { index: 0, text: "Task", checked: false }, 0, 0)).toBe(
      3,
    );
    expect(
      nativeTaskMarkerOffset(markdown, { index: 0, text: "Other", checked: false }, 0, 0),
    ).toBeNull();
    expect(
      nativeTaskMarkerOffset(markdown, { index: 0, text: "Task", checked: true }, 0, 0),
    ).toBeNull();
  });
});
