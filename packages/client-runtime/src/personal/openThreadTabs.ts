/** Most open-thread tabs the touch layout keeps; opening another drops the oldest. */
const OPEN_THREAD_TABS_CAP = 8;
/** Pixels a finger must travel sideways on the thread header to switch tabs. */
const THREAD_TAB_SWIPE_THRESHOLD_PX = 60;

/**
 * Opening a thread that has no tab puts it at the left, newest first. One that already has a
 * tab keeps its place, so tapping or swiping between tabs never reshuffles the strip.
 */
export function openThreadTab(
  tabs: ReadonlyArray<string>,
  key: string,
  cap: number = OPEN_THREAD_TABS_CAP,
): ReadonlyArray<string> {
  if (tabs.includes(key)) return tabs;
  return [key, ...tabs].slice(0, Math.max(1, cap));
}

/**
 * Removes a tab. When it was the open thread, `next` is the thread to show instead: the tab that
 * slides into its place, else the one before it, else null (no tabs left).
 */
export function closeThreadTab(
  tabs: ReadonlyArray<string>,
  key: string,
  activeKey: string | null,
): { readonly tabs: ReadonlyArray<string>; readonly next: string | null } {
  const index = tabs.indexOf(key);
  if (index === -1) return { tabs, next: null };
  const remaining = tabs.filter((tab) => tab !== key);
  if (key !== activeKey) return { tabs: remaining, next: null };
  return { tabs: remaining, next: remaining[index] ?? remaining[index - 1] ?? null };
}

/** The tab beside the open one (-1 left, 1 right), or null at either end or with no open tab. */
export function neighborThreadTab(
  tabs: ReadonlyArray<string>,
  activeKey: string | null,
  direction: -1 | 1,
): string | null {
  if (activeKey === null) return null;
  const index = tabs.indexOf(activeKey);
  if (index === -1) return null;
  return tabs[index + direction] ?? null;
}

/**
 * Which neighbor a finished header drag asks for. Dragging left reveals the tab on the right,
 * like Safari's address bar; a drag that is short or mostly vertical is not a swipe.
 */
export function resolveThreadTabSwipe(
  dx: number,
  dy: number,
  threshold: number = THREAD_TAB_SWIPE_THRESHOLD_PX,
): -1 | 1 | null {
  if (Math.abs(dx) < threshold || Math.abs(dx) <= Math.abs(dy)) return null;
  return dx < 0 ? 1 : -1;
}

/** Stored tabs from localStorage: strings only, no repeats, at most the cap. */
export function parseStoredThreadTabs(
  value: unknown,
  cap: number = OPEN_THREAD_TABS_CAP,
): ReadonlyArray<string> {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  for (const item of value) {
    if (typeof item === "string" && item.length > 0) seen.add(item);
    if (seen.size >= cap) break;
  }
  return [...seen];
}

/** Drops confirmed archived or deleted tabs without touching unavailable threads. */
export function pruneOpenThreadTabs(
  tabs: ReadonlyArray<string>,
  inactiveThreadKeys: ReadonlySet<string>,
): ReadonlyArray<string> {
  const pruned = tabs.filter((key) => !inactiveThreadKeys.has(key));
  return pruned.length === tabs.length ? tabs : pruned;
}
