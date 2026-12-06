import {
  SETTINGS_SEARCH_ITEMS,
  SETTINGS_SECTION_LABELS,
  settingsNavGroups,
  type SettingsPath,
  type SettingsSearchItem,
} from "./settingsSearch";

export const STARRED_SETTINGS_PATH = "/settings/starred";

const KNOWN_ROW_IDS: ReadonlySet<string> = new Set(SETTINGS_SEARCH_ITEMS.map((item) => item.id));
const KNOWN_PAGE_PATHS: ReadonlySet<string> = new Set(Object.keys(SETTINGS_SECTION_LABELS));

/** Rows that can be starred or hidden are the ones settings search knows by id. */
export function isKnownSettingsRowId(id: string | undefined): id is string {
  return id !== undefined && KNOWN_ROW_IDS.has(id);
}

export function isKnownSettingsPagePath(path: string): path is SettingsPath {
  return KNOWN_PAGE_PATHS.has(path);
}

/** Saved ids this build knows, deduplicated. The saved list itself keeps the rest. */
export function knownSettingsIds(
  ids: readonly string[],
  known: ReadonlySet<string> = KNOWN_ROW_IDS,
): string[] {
  return [...new Set(ids)].filter((id) => known.has(id));
}

export function toggleSettingsId(ids: readonly string[], id: string): string[] {
  return ids.includes(id) ? ids.filter((candidate) => candidate !== id) : [...ids, id];
}

export function partitionSettingsRows<T>(
  rows: readonly T[],
  rowId: (row: T) => string,
  hiddenIds: readonly string[],
): { readonly visible: T[]; readonly hidden: T[] } {
  const hidden = new Set(hiddenIds);
  const visible: T[] = [];
  const hiddenRows: T[] = [];
  for (const row of rows) (hidden.has(rowId(row)) ? hiddenRows : visible).push(row);
  return { visible, hidden: hiddenRows };
}

interface NavGroup {
  readonly heading: string;
  readonly headingHidden?: true;
  readonly paths: ReadonlyArray<SettingsPath>;
}

/** Nav groups without hidden pages, dropping a group left empty, and the hidden pages in nav order. */
export function partitionSettingsNavGroups<Group extends NavGroup>(
  groups: readonly Group[],
  hiddenPages: readonly string[],
): { readonly groups: Group[]; readonly hidden: SettingsPath[] } {
  const visibleGroups: Group[] = [];
  const hidden: SettingsPath[] = [];
  for (const group of groups) {
    const partition = partitionSettingsRows(group.paths, (path) => path, hiddenPages);
    hidden.push(...partition.hidden);
    if (partition.visible.length > 0) visibleGroups.push({ ...group, paths: partition.visible });
  }
  return { groups: visibleGroups, hidden };
}

const NAV_ORDER: readonly SettingsPath[] = settingsNavGroups(true, true).flatMap(
  (group) => group.paths,
);

/** Starred settings that exist here, grouped by page in nav order, rows in settings index order. */
export function groupStarredSettingsByPage(
  starredIds: readonly string[],
  items: readonly SettingsSearchItem[],
): Array<{ readonly to: SettingsPath; readonly items: SettingsSearchItem[] }> {
  const starred = new Set(starredIds);
  const byPage = new Map<SettingsPath, SettingsSearchItem[]>();
  for (const item of items) {
    if (!starred.has(item.id)) continue;
    const pageItems = byPage.get(item.to);
    if (pageItems) pageItems.push(item);
    else byPage.set(item.to, [item]);
  }
  return [...byPage.entries()]
    .toSorted(([left], [right]) => navIndex(left) - navIndex(right))
    .map(([to, pageItems]) => ({ to, items: pageItems }));
}

function navIndex(path: SettingsPath): number {
  const index = NAV_ORDER.indexOf(path);
  return index === -1 ? NAV_ORDER.length : index;
}
