import { describe, expect, it } from "vite-plus/test";
import { formatMarkdownSelection } from "./markdownFileEditing";

describe("Markdown formatting", () => {
  it("wraps a selection without changing adjacent text", () => {
    expect(formatMarkdownSelection("one two three", { start: 4, end: 7 }, "**", "**")).toEqual({
      contents: "one **two** three",
      cursor: 9,
    });
  });
  it("inserts inline delimiters around an empty caret", () => {
    expect(formatMarkdownSelection("one", { start: 3, end: 3 }, "_", "_")).toEqual({
      contents: "one__",
      cursor: 4,
    });
  });
  it("inserts a heading at the start of the current line", () => {
    expect(formatMarkdownSelection("one\ntwo", { start: 6, end: 6 }, "## ")).toEqual({
      contents: "one\n## two",
      cursor: 9,
    });
  });
  it("prefixes selected lines without modifying the next line", () => {
    expect(formatMarkdownSelection("one\ntwo\nthree", { start: 0, end: 8 }, "- [ ] ")).toEqual({
      contents: "- [ ] one\n- [ ] two\nthree",
      cursor: 20,
    });
  });
});
