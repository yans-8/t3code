import { describe, expect, it } from "vite-plus/test";

import { formatSelectionQuote, formatTableRowQuote } from "./quoteReply.ts";

describe("formatSelectionQuote", () => {
  it("quotes each line and ends with a blank line", () => {
    expect(formatSelectionQuote("First line\nSecond line")).toBe("> First line\n> Second line\n\n");
  });

  it("keeps paragraph breaks inside the quote and trims the edges", () => {
    expect(formatSelectionQuote("\n\n  Intro  \r\n\r\nDetails\t\n\n")).toBe(
      ">   Intro\n>\n> Details\n\n",
    );
  });

  it("returns null for an empty or blank selection", () => {
    expect(formatSelectionQuote("")).toBeNull();
    expect(formatSelectionQuote(" \n \n")).toBeNull();
  });
});

describe("formatTableRowQuote", () => {
  it("pairs each cell with its header", () => {
    expect(formatTableRowQuote(["Brand", "Status"], ["Acme", "Waiting on invoice"])).toBe(
      "> Brand: Acme · Status: Waiting on invoice\n\n",
    );
  });

  it("collapses whitespace, skips empty cells, and keeps cells without a header", () => {
    expect(formatTableRowQuote(["Task", "", "Owner"], ["  Send\n  quote ", "#12", " "])).toBe(
      "> Task: Send quote · #12\n\n",
    );
  });

  it("keeps cells past the last header", () => {
    expect(formatTableRowQuote(["Name"], ["Ada", "extra"])).toBe("> Name: Ada · extra\n\n");
  });

  it("returns null when every cell is empty", () => {
    expect(formatTableRowQuote(["A", "B"], ["", "  "])).toBeNull();
  });
});
