import { collectMarkdownReferenceDefinitions } from "@t3tools/client-runtime/markdown-details";
import { describe, expect, it } from "vite-plus/test";

import { splitMarkdownDetails } from "./markdownDetails";

describe("splitMarkdownDetails", () => {
  // regression: #28059 mobile chat showed every <details> fold open
  it("splits a top-level fold into its summary and hidden body", () => {
    const markdown =
      "Short answer.\n\n<details>\n<summary>Long details</summary>\n\nA long paragraph.\n\n</details>\n\nAfter.";
    expect(splitMarkdownDetails(markdown)).toEqual([
      { kind: "markdown", markdown: "Short answer.\n\n", sourceOffset: 0 },
      {
        kind: "details",
        summary: "Long details",
        body: "\n\nA long paragraph.\n\n",
        open: false,
        sourceOffset: 15,
      },
      { kind: "markdown", markdown: "\n\nAfter.", sourceOffset: 87 },
    ]);
  });

  it("leaves folds in code and inline tags as markdown", () => {
    for (const markdown of [
      "```html\n<details>\n<summary>Code</summary>\n</details>\n```",
      "Use `<details>` for folds.",
      "Text <details><summary>inline</summary>body</details> more",
      "<!-- <details> -->\n\nVisible answer.",
    ]) {
      expect(splitMarkdownDetails(markdown)).toEqual([
        { kind: "markdown", markdown, sourceOffset: 0 },
      ]);
    }
  });

  it("keeps a comparison readable with folded evidence and reference links", () => {
    const markdown = [
      "\uFEFF# Sample Northline first",
      "",
      "| Supplier | Ships |",
      "| --- | --- |",
      "| Northline | Tuesday |",
      "",
      "<details>",
      "<summary>Why Northline &amp; why now</summary>",
      "",
      "See the [quote][proof].",
      "",
      "</details>",
      "",
      "[proof]: https://example.com/quote",
      "",
      "```md",
      "[not-a-reference]: https://example.com/code",
      "```",
    ].join("\n");
    expect(splitMarkdownDetails(markdown)).toMatchObject([
      { kind: "markdown", markdown: expect.stringContaining("| Northline | Tuesday |") },
      {
        kind: "details",
        summary: "Why Northline & why now",
        open: false,
        sourceOffset: markdown.indexOf("<details>"),
        body: expect.stringContaining("[quote][proof]"),
      },
      { kind: "markdown", markdown: expect.stringContaining("[proof]:") },
    ]);
    expect(collectMarkdownReferenceDefinitions(markdown)).toEqual([
      "[proof]: https://example.com/quote",
    ]);
  });

  it("folds the rest of a reply whose closing tag has not streamed yet", () => {
    expect(splitMarkdownDetails("<details>\n<summary>Plan</summary>\n\nStep one")).toEqual([
      { kind: "details", summary: "Plan", body: "\n\nStep one", open: false, sourceOffset: 0 },
    ]);
    expect(
      splitMarkdownDetails("<details>\n<summary>Plan</summary>\n\n```html\n</details>"),
    ).toMatchObject([{ kind: "details", body: "\n\n```html\n</details>" }]);
  });

  it("reads a summary whose tags hold a quoted `>`", () => {
    expect(
      splitMarkdownDetails(
        `<details>\n<summary title="a > b"><b title='c > d'>Step &amp; check</b></summary>\n\nBody\n\n</details>`,
      ),
    ).toMatchObject([{ kind: "details", summary: "Step & check", body: "\n\nBody\n\n" }]);
  });
});
