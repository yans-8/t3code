export type TouchTab = "needs-you" | "threads" | "session" | "today";

/**
 * The bottom tab the phone layout lights up. Threads wins while its sheet is open, since the
 * sheet covers whatever page is behind it; a thread page lights no tab.
 */
export function resolveActiveTouchTab(input: {
  readonly pathname: string;
  readonly threadsSheetOpen: boolean;
}): TouchTab | null {
  if (input.threadsSheetOpen) return "threads";
  const { pathname } = input;
  if (pathname === "/") return "needs-you";
  if (pathname === "/end-of-day") return "today";
  if (pathname.startsWith("/session/")) return "session";
  return null;
}

/** "9+" past nine, so the badge stays one size. */
export function formatTouchTabBadge(count: number): string | null {
  if (count <= 0) return null;
  return count > 9 ? "9+" : String(count);
}
