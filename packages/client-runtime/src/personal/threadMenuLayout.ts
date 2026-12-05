import type { ThreadMenuLayout } from "@t3tools/contracts";

/** One customizable entry of the thread menu; toggled pairs such as pin and unpin share a slot. */
const THREAD_MENU_SLOTS = [
  "find",
  "open-session-mode",
  "new-thread-on-branch",
  "continue-in-new-thread",
  "pin",
  "settle",
  "snooze",
  "move-to-folder",
  "rename",
  "regenerate-title",
  "mark-unread",
  "share-guest",
  "filter-by-project",
  "turn-into-project",
  "auto-settle",
  "copy",
  "project-settings",
  "archive",
  "delete",
] as const;

export type ThreadMenuSlot = (typeof THREAD_MENU_SLOTS)[number];

/**
 * Rename can be moved but never hidden. Archive and delete can be hidden: the thread row has its
 * own archive gesture and the command palette keeps both (Yan, 2026-12-03). The Mac and iOS menus
 * both read this one set.
 */
export const THREAD_MENU_ESSENTIAL_SLOTS: ReadonlySet<string> = new Set<ThreadMenuSlot>(["rename"]);

/**
 * On touch the menu is reached with a long press, so the triage actions a swipe would otherwise
 * offer lead it while the user has not chosen an order of their own.
 */
const TOUCH_THREAD_MENU_LEADING_SLOTS: ReadonlyArray<ThreadMenuSlot> = [
  "archive",
  "move-to-folder",
  "snooze",
];

const SLOT_BY_ITEM_ID: Readonly<Record<string, ThreadMenuSlot>> = {
  unpin: "pin",
  unsettle: "settle",
  unsnooze: "snooze",
  // Clients that list copy actions directly instead of in a Copy submenu.
  "copy-thread": "copy",
  "copy-thread-id": "copy",
  "copy-path": "copy",
  "copy-branch": "copy",
};

/** The slot a menu item belongs to; items outside every slot keep their own id. */
function threadMenuSlot(id: string): string {
  return SLOT_BY_ITEM_ID[id] ?? id;
}

/** The slots in menu order: the saved order first, then the rest in default order. */
export function resolveThreadMenuSlotOrder(
  layout: Pick<ThreadMenuLayout, "order">,
): ReadonlyArray<ThreadMenuSlot> {
  const known = new Set<string>(THREAD_MENU_SLOTS);
  const ordered = new Set<string>();
  for (const id of layout.order) if (known.has(id)) ordered.add(id);
  return [
    ...(ordered as Set<ThreadMenuSlot>),
    ...THREAD_MENU_SLOTS.filter((slot) => !ordered.has(slot)),
  ];
}

export function isThreadMenuSlotHidden(
  layout: Pick<ThreadMenuLayout, "hidden">,
  slot: string,
): boolean {
  return !THREAD_MENU_ESSENTIAL_SLOTS.has(slot) && layout.hidden.includes(slot);
}

/** The user's layout, or the touch default (Archive, Move to folder, Snooze first) without one. */
export function touchThreadMenuLayout(layout: ThreadMenuLayout | undefined): ThreadMenuLayout {
  const hidden = layout?.hidden ?? [];
  return layout !== undefined && layout.order.length > 0
    ? { order: layout.order, hidden }
    : { order: TOUCH_THREAD_MENU_LEADING_SLOTS, hidden };
}

interface ThreadMenuLayoutItem {
  readonly id: string;
  readonly separatorBefore?: boolean | undefined;
}

/**
 * Reorders and filters the default menu. A separator sits between neighbors that came from
 * different default groups, so moving an item into another group's run follows that run.
 * Items outside every slot keep their place after the slotted ones.
 */
export function applyThreadMenuLayout<Item extends ThreadMenuLayoutItem>(
  items: ReadonlyArray<Item>,
  layout: ThreadMenuLayout | undefined,
): ReadonlyArray<Item> {
  if (layout === undefined || (layout.order.length === 0 && layout.hidden.length === 0)) {
    return items;
  }
  let group = 0;
  const entries = items.map((item, index) => {
    if (index > 0 && item.separatorBefore) group += 1;
    return { item, group, slot: threadMenuSlot(item.id) };
  });
  const rank = new Map<string, number>(
    resolveThreadMenuSlotOrder(layout).map((slot, index) => [slot, index]),
  );
  const rankOf = (slot: string) => rank.get(slot) ?? Number.MAX_SAFE_INTEGER;
  const placed = entries
    .map((entry, index) => ({ entry, index }))
    .filter(({ entry }) => !isThreadMenuSlotHidden(layout, entry.slot))
    .sort((a, b) => rankOf(a.entry.slot) - rankOf(b.entry.slot) || a.index - b.index)
    .map(({ entry }) => entry);
  return placed.map(({ item, group: itemGroup }, index) => {
    const { separatorBefore: _separatorBefore, ...rest } = item;
    return (
      index > 0 && placed[index - 1]!.group !== itemGroup
        ? { ...rest, separatorBefore: true }
        : rest
    ) as Item;
  });
}
