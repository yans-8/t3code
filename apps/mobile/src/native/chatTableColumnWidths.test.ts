import { describe, expect, it } from "vite-plus/test";
import { chatTableCellLines, fitChatTableColumns } from "./chatTableColumnWidths";

const PAD = 17;
const text = (min: number, max: number, cap = 10_000, numeric = false) => ({
  min: min + PAD,
  max: max + PAD,
  cap,
  numeric,
});

describe("fitChatTableColumns", () => {
  it("keeps one-line widths when the table fits", () => {
    expect(fitChatTableColumns([text(10, 20), text(40, 200)], 400, PAD)).toEqual([37, 217]);
  });

  it("wraps a short label column to two lines beside a long column instead of splitting the pane", () => {
    // The screenshot case: #, a 36-character Feature column, a 150-character description.
    const [number, feature, fixes] = fitChatTableColumns(
      [text(12, 12, 195, true), text(105, 340, 390), text(110, 1450, 390)],
      650,
      PAD,
    );
    expect(number).toBe(29);
    expect(feature).toBeGreaterThanOrEqual(PAD + 340 / 2);
    expect(feature).toBeLessThan(230);
    expect(fixes).toBeGreaterThan(feature!);
    expect(number! + feature! + fixes!).toBeLessThanOrEqual(650);
  });

  it("fits a slightly too wide table by wrapping the long column, not the short ones", () => {
    // Portrait Duo: the 60% cap on the description pushed the grid 30pt past the pane.
    const columns = [
      text(12, 12, 130, true),
      text(80, 210, 260),
      text(100, 1450, 260),
      text(60, 60, 260),
    ];
    const widths = fitChatTableColumns(columns, 438, PAD);
    const feature = PAD + Math.ceil((210 / 2) * 1.1);
    expect(widths[0]).toBe(29);
    expect(widths[1]).toBe(feature);
    expect(widths[3]).toBe(77);
    expect(widths.reduce((total, width) => total + width, 0)).toBeLessThanOrEqual(438);
  });

  it("shrinks two long columns together once they reach the same slack", () => {
    const widths = fitChatTableColumns(
      [text(50, 900, 300), text(50, 900, 300), text(40, 40)],
      400,
      PAD,
    );
    expect(widths[0]).toBe(widths[1]);
    expect(widths[2]).toBe(57);
    expect(widths.reduce((total, width) => total + width, 0)).toBeLessThanOrEqual(400);
  });

  it("never squeezes a column below its longest word and scrolls instead", () => {
    const widths = fitChatTableColumns([text(150, 600), text(150, 600), text(150, 600)], 300, PAD);
    for (const width of widths) expect(width).toBeGreaterThanOrEqual(167);
  });

  it("does not wrap numeric columns", () => {
    expect(fitChatTableColumns([text(80, 80, 10_000, true), text(50, 900)], 400, PAD)[0]).toBe(97);
  });
});

describe("chatTableCellLines", () => {
  it("shows a cell in full when the cut would hide only a little", () => {
    expect(chatTableCellLines(3, 2)).toBeUndefined();
    expect(chatTableCellLines(9, 6)).toBeUndefined();
  });

  it("cuts a cell when at least a third would be hidden", () => {
    expect(chatTableCellLines(4, 2)).toBe(2);
    expect(chatTableCellLines(10, 6)).toBe(6);
  });

  it("holds the limit until the cell is measured", () => {
    expect(chatTableCellLines(null, 6)).toBe(6);
  });
});
