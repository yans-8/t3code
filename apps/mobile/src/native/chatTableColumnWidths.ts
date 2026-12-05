export interface ChatTableColumnBounds {
  /** Narrowest useful width: the longest unbreakable word plus padding. */
  readonly min: number;
  /** Width of the longest value on one line plus padding. */
  readonly max: number;
  /** Upper limit for this column, such as the pinned column's share of the pane. */
  readonly cap: number;
  /** Numbers never wrap. */
  readonly numeric: boolean;
}

// Word wrapping never splits text evenly; leave a little room so two lines actually fit.
const WRAP_SLACK = 1.1;

/**
 * Fits grid columns to the pane, like the browser's auto table layout but aiming for two lines:
 * wrappable columns shrink to fit their longest value in `maxLines` lines (never below their
 * longest word), then leftover width goes to the columns that still overflow. Too wide: scroll.
 */
export function fitChatTableColumns(
  columns: ReadonlyArray<ChatTableColumnBounds>,
  available: number,
  padding: number,
  maxLines = 2,
): number[] {
  const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);
  const full = columns.map((column) => Math.min(column.cap, column.max));
  if (sum(full) <= available) return full;
  const compact = columns.map((column, index) => {
    if (column.numeric) return full[index]!;
    const twoLine = padding + Math.ceil(((column.max - padding) / maxLines) * WRAP_SLACK);
    return Math.min(full[index]!, Math.max(column.min, twoLine));
  });
  const room = available - sum(compact);
  if (room <= 0) return compact;
  // Weigh by the uncapped overflow, so a column far wider than the pane takes most of the room.
  const growth = columns.map((column, index) => Math.max(0, column.max - compact[index]!));
  const totalGrowth = sum(growth);
  if (totalGrowth === 0) return compact;
  return compact.map((width, index) =>
    // The scroll cap no longer applies once the table fits: room left over is the pane's.
    Math.min(columns[index]!.max, Math.floor(width + (room * growth[index]!) / totalGrowth)),
  );
}

/** Value-cell line limit: a table that fits the pane stops only paragraphs; a scrolling grid keeps rows short. */
export const chatTableCellLineLimit = (fits: boolean) => (fits ? 6 : 2);

/**
 * Lines to show for a cell that wraps to `lines` lines. A cell within half again of its limit
 * reads in full, so a cut always hides at least a third of the text and never just a few words.
 */
export function chatTableCellLines(lines: number | null, limit: number): number | undefined {
  if (lines === null) return limit;
  return lines > Math.floor(limit * 1.5) ? limit : undefined;
}
