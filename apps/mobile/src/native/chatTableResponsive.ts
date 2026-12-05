// Actual table width in points, not the physical device or full window width.
export const CHAT_TABLE_GRID_MIN_WIDTH = 520;

export function defaultChatTableGrid(width: number): boolean {
  return width >= CHAT_TABLE_GRID_MIN_WIDTH;
}
