import { threadFolderIdOf } from "@t3tools/client-runtime/state/thread-folders";
import type { ThreadFolder } from "@t3tools/contracts";

import type { ThreadListV2ListItem, ThreadListV2ThreadListItem } from "../../threads/threadListV2";

export interface ThreadListFolderListItem {
  readonly type: "personal-folder";
  readonly key: string;
  readonly folder: ThreadFolder;
  readonly count: number;
  readonly expanded: boolean;
}

export type HomeThreadListItem =
  | Exclude<ThreadListV2ListItem, ThreadListV2ThreadListItem>
  | (ThreadListV2ThreadListItem & { readonly folderId?: string })
  | ThreadListFolderListItem;

export function threadListFolderKey(folderId: string): string {
  return `personal-folder:${folderId}`;
}

function isShelfHeader(item: ThreadListV2ListItem): boolean {
  return (
    item.type === "v2-working-shelf" ||
    item.type === "v2-snoozed-shelf" ||
    item.type === "v2-settled-shelf"
  );
}

/**
 * Files the list's quiet threads into the user's folders, listed above the rest of the inbox
 * and below pinned threads. Only inbox rows that `canFile` accepts move: pinned, working,
 * snoozed and settled rows, and threads that need the user, stay where the list put them.
 * Every folder shows, empty ones too, unless `onlyNonEmpty` (a project filter is on).
 */
export function withThreadListFolders(
  items: ReadonlyArray<ThreadListV2ListItem>,
  input: {
    readonly folders: ReadonlyArray<ThreadFolder>;
    readonly collapsedFolderIds: ReadonlySet<string>;
    readonly canFile: (item: ThreadListV2ThreadListItem) => boolean;
    readonly onlyNonEmpty: boolean;
    /** The thread open beside the list stays in place, so a closed folder cannot hide it. */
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
    if (inboxRow && item.type === "v2-thread") {
      const folderId = threadFolderIdOf(item.item.thread.source.tags, folderIds);
      const selected =
        `${item.item.thread.environmentId}:${item.item.thread.id}` === input.selectedThreadKey;
      if (folderId !== null && !selected && input.canFile(item)) {
        filed.set(folderId, [...(filed.get(folderId) ?? []), { ...item, folderId }]);
        continue;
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
      ...(expanded ? threads : []),
    ];
  });
  const at = insertAt ?? rest.length;
  return [...rest.slice(0, at), ...folderRows, ...rest.slice(at)];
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
    previous.folderId !== item.folderId
  )
    return false;
  return threadItemsAreEqual(previous, item);
}
