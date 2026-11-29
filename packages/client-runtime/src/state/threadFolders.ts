import { threadFolderIdFromTag, threadFolderTag, type ThreadFolder } from "@t3tools/contracts";

interface TaggedThread {
  readonly source: { readonly tags?: ReadonlyArray<string> | undefined };
}

/** The folder a thread is in: its first folder tag that names a folder that still exists. */
export function threadFolderIdOf(
  tags: ReadonlyArray<string> | undefined,
  folderIds: ReadonlySet<string>,
): string | null {
  for (const tag of tags ?? []) {
    const id = threadFolderIdFromTag(tag);
    if (id !== null && folderIds.has(id)) return id;
  }
  return null;
}

/**
 * Tag changes that put a thread in `folderId`, or in no folder for null. A thread is in one
 * folder at a time, so every other folder tag goes, deleted folders' leftovers included.
 */
export function planThreadFolderMove(
  tags: ReadonlyArray<string> | undefined,
  folderId: string | null,
): Array<{ readonly tag: string; readonly tagged: boolean }> {
  const current = tags ?? [];
  const target = folderId === null ? null : threadFolderTag(folderId);
  return [
    ...(target !== null && !current.includes(target) ? [{ tag: target, tagged: true }] : []),
    ...current
      .filter((tag) => tag !== target && threadFolderIdFromTag(tag) !== null)
      .map((tag) => ({ tag, tagged: false })),
  ];
}

/** A thread's tags once `planThreadFolderMove` has been applied. */
export function tagsAfterThreadFolderMove(
  tags: ReadonlyArray<string> | undefined,
  folderId: string | null,
): string[] {
  const changes = planThreadFolderMove(tags, folderId);
  const removed = new Set(changes.filter((change) => !change.tagged).map((change) => change.tag));
  return [
    ...(tags ?? []).filter((tag) => !removed.has(tag)),
    ...changes.filter((change) => change.tagged).map((change) => change.tag),
  ];
}

/**
 * The threads a drop onto `targetFolderId` (null for no folder) actually moves, each with the
 * folder it leaves. Threads already there stay out, so a drop that changes nothing is empty.
 */
export function planThreadFolderDrop<TThread extends TaggedThread>(
  threads: ReadonlyArray<TThread>,
  folderIds: ReadonlySet<string>,
  targetFolderId: string | null,
): Array<{ readonly thread: TThread; readonly from: string | null }> {
  return threads.flatMap((thread) => {
    const from = threadFolderIdOf(thread.source.tags, folderIds);
    return from === targetFolderId ? [] : [{ thread, from }];
  });
}

/**
 * Splits threads between personal folders, in folder order, and the threads in none.
 * Every folder is listed, empty ones too; threads keep their input order.
 */
export function groupThreadsByFolder<TThread extends TaggedThread>(
  folders: ReadonlyArray<ThreadFolder>,
  threads: ReadonlyArray<TThread>,
): {
  readonly folders: Array<{ readonly folder: ThreadFolder; readonly threads: TThread[] }>;
  readonly unfiled: TThread[];
} {
  const grouped = folders.map((folder) => ({ folder, threads: [] as TThread[] }));
  const byId = new Map(grouped.map((entry) => [entry.folder.id, entry] as const));
  const folderIds = new Set(byId.keys());
  const unfiled: TThread[] = [];
  for (const thread of threads) {
    const id = threadFolderIdOf(thread.source.tags, folderIds);
    const entry = id === null ? undefined : byId.get(id);
    if (entry === undefined) unfiled.push(thread);
    else entry.threads.push(thread);
  }
  return { folders: grouped, unfiled };
}

/** Trims and collapses whitespace; null when nothing is left. */
export function normalizeThreadFolderName(name: string): string | null {
  const normalized = name.replace(/\s+/gu, " ").trim().slice(0, 64).trim();
  return normalized.length === 0 ? null : normalized;
}

/** What a Move to folder menu offers for some threads. */
export interface MoveToFolderMenuState {
  readonly folders: ReadonlyArray<ThreadFolder>;
  /** The one folder every target is in, checked in the menu; null when none or mixed. */
  readonly currentFolderId: string | null;
  /** Whether any target is in a folder, so "Remove from folder" has something to do. */
  readonly anyInFolder: boolean;
}

/** The Move to folder menu for `targets`; null when there is nothing to move. */
export function moveToFolderMenuState(
  folders: ReadonlyArray<ThreadFolder>,
  targets: ReadonlyArray<TaggedThread>,
): MoveToFolderMenuState | null {
  if (targets.length === 0) return null;
  const folderIds = new Set(folders.map((folder) => folder.id));
  const current = targets.map((thread) => threadFolderIdOf(thread.source.tags, folderIds));
  return {
    folders,
    currentFolderId: current.every((id) => id === current[0]) ? (current[0] ?? null) : null,
    anyInFolder: current.some((id) => id !== null),
  };
}

const MOVE_TO_FOLDER_MENU_ID = "move-to-folder";
const MOVE_TO_FOLDER_PREFIX = `${MOVE_TO_FOLDER_MENU_ID}:`;
export const MOVE_TO_NEW_FOLDER_ID = `${MOVE_TO_FOLDER_PREFIX}new` as const;
export const MOVE_TO_NO_FOLDER_ID = `${MOVE_TO_FOLDER_PREFIX}none` as const;

export type MoveToFolderMenuId =
  | typeof MOVE_TO_FOLDER_MENU_ID
  | `${typeof MOVE_TO_FOLDER_PREFIX}${string}`;

/** The menu item id that picks `folderId`. */
export function moveToFolderItemId(folderId: string): MoveToFolderMenuId {
  return `${MOVE_TO_FOLDER_PREFIX}${folderId}`;
}

export type MoveToFolderChoice =
  | { readonly kind: "folder"; readonly folderId: string }
  | { readonly kind: "new" }
  | { readonly kind: "none" };

export function parseMoveToFolderChoice(id: string): MoveToFolderChoice | null {
  if (id === MOVE_TO_NEW_FOLDER_ID) return { kind: "new" };
  if (id === MOVE_TO_NO_FOLDER_ID) return { kind: "none" };
  if (!id.startsWith(MOVE_TO_FOLDER_PREFIX)) return null;
  const folderId = id.slice(MOVE_TO_FOLDER_PREFIX.length);
  return folderId.length === 0 ? null : { kind: "folder", folderId };
}
