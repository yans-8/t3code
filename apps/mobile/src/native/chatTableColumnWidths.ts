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
 * Fits grid columns to the pane, like the browser's auto table layout: the grid scrolls only when
 * the columns' longest words cannot fit. Each wrappable column aims for its longest value in
 * `maxLines` lines; when that is too wide, the columns with the most slack wrap further first.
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
  if (room < 0) {
    const least = columns.map((column, index) => Math.min(compact[index]!, column.min));
    if (sum(least) > available) return compact;
    // Short columns keep their lines: shrink the columns with the most slack, levelling them down.
    const slack = compact.map((width, index) => width - least[index]!);
    const levels = [...new Set(slack)].sort((x, y) => y - x);
    let deficit = -room;
    let level = levels[0]!;
    for (const next of [...levels.slice(1), 0]) {
      const shrinking = slack.filter((value) => value >= level).length;
      const step = Math.min(level - next, deficit / shrinking);
      level -= step;
      deficit -= step * shrinking;
      if (deficit <= 0) break;
    }
    const widths = compact.map((width, index) => width - Math.max(0, slack[index]! - level));
    return widths.map(Math.floor);
  }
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
