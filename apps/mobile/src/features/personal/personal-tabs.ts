import type { NavigationTab } from "../layout/workspace/navigation-tab-order";

/** The personal shell's bottom tabs on iPhone; Needs you is home. */
export const PERSONAL_TAB_ORDER = [
  "needsYou",
  "threads",
  "session",
  "today",
] as const satisfies ReadonlyArray<NavigationTab>;

export const PERSONAL_HOME_TAB = "needsYou" satisfies NavigationTab;

/**
 * The tabs the bar shows. Beside a sidebar (iPad at full or two-thirds width) Needs you sits at
 * the top of the Threads sidebar instead, as on the Mac; narrower windows get the phone's tabs.
 */
export function personalTabOrder(splitView: boolean): ReadonlyArray<NavigationTab> {
  return splitView ? PERSONAL_TAB_ORDER.filter((tab) => tab !== "needsYou") : PERSONAL_TAB_ORDER;
}

/** The tab to show: a tab the bar does not list falls back to its first, and Needs you to Threads. */
export function resolvePersonalSelectedTab(
  selected: NavigationTab,
  splitView: boolean,
): NavigationTab {
  const order = personalTabOrder(splitView);
  if (order.includes(selected)) return selected;
  return selected === "needsYou" ? "threads" : (order[0] ?? "threads");
}
