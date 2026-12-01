import { threadFolderIdOf } from "@t3tools/client-runtime/state/thread-folders";
import type { ThreadFolder } from "@t3tools/contracts";

import {
  resolveThreadListV2RowStatus,
  type ThreadListV2ListItem,
  type ThreadListV2ThreadListItem,
} from "../../threads/threadListV2";

export interface ThreadListFolderListItem {
  readonly type: "personal-folder";
  readonly key: string;
  readonly folder: ThreadFolder;
  readonly count: number;
  readonly expanded: boolean;
}

export type HomeThreadListItem =
  | Exclude<ThreadListV2ListItem, ThreadListV2ThreadListItem>
  | (ThreadListV2ThreadListItem & {
      readonly folderId?: string;
      readonly isLastInFolder?: boolean;
    })
  | ThreadListFolderListItem;

export function threadListFolderKey(folderId: string): string {
  return `personal-folder:${folderId}`;
}

export function reorderThreadFolderList(
  folders: ReadonlyArray<ThreadFolder>,
  fromId: string,
  toId: string,
  placement: "before" | "after",
): ReadonlyArray<ThreadFolder> {
  if (fromId === toId) return folders;
  const moved = folders.find((folder) => folder.id === fromId);
  if (!moved) return folders;
  const order = folders.filter((folder) => folder.id !== fromId);
  const target = order.findIndex((folder) => folder.id === toId);
  if (target < 0) return folders;
  order.splice(target + (placement === "after" ? 1 : 0), 0, moved);
  return order.every((folder, index) => folder === folders[index]) ? folders : order;
}

function isShelfHeader(item: ThreadListV2ListItem): boolean {
  return (
    item.type === "v2-working-shelf" ||
    item.type === "v2-snoozed-shelf" ||
    item.type === "v2-settled-shelf"
  );
}

export function canFileThreadListRow(item: ThreadListV2ThreadListItem): boolean {
  const status = resolveThreadListV2RowStatus(item.item.thread);
  return (
    status === "working" ||
    status === "waiting" ||
    (status === "ready" && item.item.wokeAt === null)
  );
}

/**
 * Files the list's eligible threads into the user's folders, listed above the rest of the inbox
 * and below pinned threads. Pinned threads keep a shortcut above their folder.
 * Snoozed and settled rows, and unpinned inbox rows rejected by `canFile`, stay in place.
 * Every folder shows, empty ones too, unless `onlyNonEmpty` (a project filter is on).
 */
export function withThreadListFolders(
  items: ReadonlyArray<ThreadListV2ListItem>,
  input: {
    readonly folders: ReadonlyArray<ThreadFolder>;
    readonly collapsedFolderIds: ReadonlySet<string>;
    readonly canFile: (item: ThreadListV2ThreadListItem) => boolean;
    readonly onlyNonEmpty: boolean;
    /** Keep the current thread visible even when its folder is collapsed. */
    readonly keepSelectionInFolder?: boolean;
    readonly selectedThreadKey: string | null;
  },
): ReadonlyArray<HomeThreadListItem> {
  if (input.folders.length === 0) return items;
  const folderIds = new Set(input.folders.map((folder) => folder.id));
  const filed = new Map<
    string,
    Array<ThreadListV2ThreadListItem & { readonly folderId: string }>
  >();
  const rest: ThreadListV2ListItem[] = [];
  let insertAt: number | null = null;
  let inInbox = true;
  for (const item of items) {
    if (isShelfHeader(item)) inInbox = false;
    const inboxRow =
      inInbox && item.type === "v2-thread" && !item.item.pinned && !item.item.snoozed;
    if (insertAt === null && (inboxRow || isShelfHeader(item))) insertAt = rest.length;
    if (inInbox && item.type === "v2-thread" && !item.item.snoozed) {
      const folderId = threadFolderIdOf(item.item.thread.source.tags, folderIds);
      const selected =
        `${item.item.thread.environmentId}:${item.item.thread.id}` === input.selectedThreadKey;
      if (
        folderId !== null &&
        (!selected || input.keepSelectionInFolder) &&
        (item.item.pinned || input.canFile(item))
      ) {
        const row = item.item.pinned
          ? { ...item, key: `folder:${item.key}`, canMoveUp: false, canMoveDown: false }
          : item;
        filed.set(folderId, [...(filed.get(folderId) ?? []), { ...row, folderId }]);
        if (!item.item.pinned) continue;
      }
    }
    rest.push(item);
  }
  const folderRows = input.folders.flatMap((folder): HomeThreadListItem[] => {
    const threads = filed.get(folder.id) ?? [];
    if (threads.length === 0 && input.onlyNonEmpty) return [];
    const expanded = !input.collapsedFolderIds.has(folder.id);
    return [
      {
        type: "personal-folder",
        key: threadListFolderKey(folder.id),
        folder,
        count: threads.length,
        expanded,
      },
      ...(expanded
        ? threads
        : threads.filter(
            ({ item }) =>
              `${item.thread.environmentId}:${item.thread.id}` === input.selectedThreadKey,
          )),
    ];
  });
  const at = insertAt ?? rest.length;
  const combined: HomeThreadListItem[] = [...rest.slice(0, at), ...folderRows, ...rest.slice(at)];
  return combined.map((entry, index): HomeThreadListItem => {
    if (entry.type !== "v2-thread" && entry.type !== "v2-pending") return entry;
    const next = combined[index + 1];
    const isFolderRow = entry.type === "v2-thread" && entry.folderId !== undefined;
    const isLastInFolder =
      isFolderRow && (next?.type !== "v2-thread" || next.folderId !== entry.folderId);
    const showTrailingDivider =
      !isLastInFolder &&
      (next?.type === "v2-thread" || (next?.type === "v2-pending" && !next.showPendingDivider));
    if (entry.type === "v2-thread") {
      return showTrailingDivider === entry.showTrailingDivider &&
        isLastInFolder === (entry.isLastInFolder === true)
        ? entry
        : { ...entry, showTrailingDivider, ...(isLastInFolder ? { isLastInFolder: true } : {}) };
    }
    return showTrailingDivider === entry.showTrailingDivider
      ? entry
      : { ...entry, showTrailingDivider };
  });
}

export function homeThreadListItemsAreEqual(
  previous: HomeThreadListItem,
  item: HomeThreadListItem,
  threadItemsAreEqual: (previous: ThreadListV2ListItem, item: ThreadListV2ListItem) => boolean,
): boolean {
  if (item.type === "personal-folder" || previous.type === "personal-folder") {
    return (
      item.type === "personal-folder" &&
      previous.type === "personal-folder" &&
      previous.key === item.key &&
      previous.folder.name === item.folder.name &&
      previous.count === item.count &&
      previous.expanded === item.expanded
    );
  }
  if (
    previous.type === "v2-thread" &&
    item.type === "v2-thread" &&
    (previous.folderId !== item.folderId || previous.isLastInFolder !== item.isLastInFolder)
  )
    return false;
  return threadItemsAreEqual(previous, item);
}
