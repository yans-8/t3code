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
