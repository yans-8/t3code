import { useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  normalizeThreadFolderName,
  planThreadFolderMove,
  type MoveToFolderChoice,
} from "@t3tools/client-runtime/state/thread-folders";
import { MAX_THREAD_FOLDERS, type EnvironmentId, type ThreadFolder } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import * as Haptics from "../../../lib/appHaptics";
import { msg } from "gt-react-native";

import * as Dialog from "../../../components/ui/Dialog";
import { m } from "../../../i18n/messages";
import { uuidv4 } from "../../../lib/uuid";
import { appAtomRegistry } from "../../../state/atom-registry";
import { environmentServerConfigsAtom, serverEnvironment } from "../../../state/server";
import { threadEnvironment } from "../../../state/threads";
import { workspaceConnections } from "../../../state/workspace";
import { reorderThreadFolderList } from "./threadListFolders";

type FolderThread = Pick<EnvironmentThreadShell, "environmentId" | "id" | "source">;

/** Folder lists of the connected environments, first one first. */
function connectedFolderLists(get: <A>(atom: Atom.Atom<A>) => A): ReadonlyArray<{
  readonly environmentId: EnvironmentId;
  readonly folders: ReadonlyArray<ThreadFolder>;
}> {
  const configs = get(environmentServerConfigsAtom);
  return get(workspaceConnections.environmentsAtom).flatMap((environment) => {
    const config = configs.get(environment.environmentId);
    return environment.connectionState === "connected" && config !== undefined
      ? [{ environmentId: environment.environmentId, folders: config.settings.threadFolders }]
      : [];
  });
}

/**
 * The folder list is a shared server setting each environment keeps a copy of, so the phone
 * shows every connected environment's folders once, in the first environment's order.
 */
export const threadFoldersAtom = Atom.make((get): ReadonlyArray<ThreadFolder> => {
  const seen = new Set<string>();
  const folders: ThreadFolder[] = [];
  for (const list of connectedFolderLists(get)) {
    for (const folder of list.folders) {
      if (seen.has(folder.id)) continue;
      seen.add(folder.id);
      folders.push(folder);
    }
  }
  return folders;
}).pipe(Atom.withLabel("mobile:personal:thread-folders"));

export function useThreadFolders(): ReadonlyArray<ThreadFolder> {
  return useAtomValue(threadFoldersAtom);
}

function failureText(result: Parameters<typeof squashAtomCommandFailure>[0]): string {
  const error = squashAtomCommandFailure(result);
  return error instanceof Error
    ? (errorDisplayMessage(error, m) ?? error.message)
    : m(msg("An error occurred."));
}

/** Writes `next(current)` to every connected environment's folder list. */
async function writeFolders(
  next: (current: ReadonlyArray<ThreadFolder>) => ReadonlyArray<ThreadFolder>,
): Promise<boolean> {
  const lists = connectedFolderLists((atom) => appAtomRegistry.get(atom));
  const results = await Promise.all(
    lists.flatMap((list) => {
      const folders = next(list.folders);
      if (folders === list.folders) return [];
      return runAtomCommand(
        appAtomRegistry,
        serverEnvironment.updateSettings,
        {
          environmentId: list.environmentId,
          input: { patch: { threadFolders: [...folders] } },
        },
        { reportFailure: false },
      );
    }),
  );
  const failure = results.find(
    (result) => result._tag === "Failure" && !isAtomCommandInterrupted(result),
  );
  if (failure === undefined || failure._tag !== "Failure") return true;
  Dialog.alert(m(msg("Could not save folders")), failureText(failure));
  return false;
}

export async function reorderThreadFolders(
  fromId: string,
  toId: string,
  placement: "before" | "after",
): Promise<void> {
  await writeFolders((current) => reorderThreadFolderList(current, fromId, toId, placement));
}

/** Puts `threads` in `folderId`, or in no folder for null. Each thread keeps one folder tag. */
export async function moveThreadsToFolder(
  threads: ReadonlyArray<FolderThread>,
  folderId: string | null,
  feedback = true,
): Promise<boolean> {
  const results = await Promise.all(
    threads.map(async (thread) => {
      for (const change of planThreadFolderMove(thread.source.tags, folderId)) {
        const result = await runAtomCommand(
          appAtomRegistry,
          threadEnvironment.setTag,
          { environmentId: thread.environmentId, input: { threadId: thread.id, ...change } },
          { reportFailure: false },
        );
        if (result._tag === "Failure") return result;
      }
      return null;
    }),
  );
  const failure = results.find((result) => result !== null && !isAtomCommandInterrupted(result));
  if (failure == null) {
    if (feedback) void Haptics.selectionAsync();
    return true;
  }
  Dialog.alert(m(msg("Could not move the thread")), failureText(failure));
  return false;
}

function promptFolderName(input: {
  readonly title: string;
  readonly confirmText: string;
  readonly initialValue: string;
}): Promise<string | null> {
  return new Promise((resolve) => {
    Dialog.prompt({
      title: input.title,
      initialValue: input.initialValue,
      placeholder: m(msg("Folder name")),
      confirmText: input.confirmText,
      onConfirm: (value) => resolve(normalizeThreadFolderName(value)),
      onCancel: () => resolve(null),
    });
  });
}

/** Asks for a name and adds the folder everywhere; null when the user cancels. */
export async function createThreadFolder(): Promise<ThreadFolder | null> {
  if (appAtomRegistry.get(threadFoldersAtom).length >= MAX_THREAD_FOLDERS) {
    Dialog.alert(
      m(msg("Folder limit reached")),
      m(msg("Delete a folder to make room for another.")),
    );
    return null;
  }
  const name = await promptFolderName({
    title: m(msg("New folder")),
    confirmText: m(msg("Create", { $context: "verb, create a folder" })),
    initialValue: "",
  });
  if (name === null) return null;
  const folder = { id: uuidv4(), name };
  return (await writeFolders((current) => [...current, folder])) ? folder : null;
}

export async function renameThreadFolder(folder: ThreadFolder): Promise<void> {
  const name = await promptFolderName({
    title: m(msg("Rename folder")),
    confirmText: m(msg("Rename", { $context: "verb, rename a folder" })),
    initialValue: folder.name,
  });
  if (name === null || name === folder.name) return;
  await writeFolders((current) =>
    current.map((candidate) => (candidate.id === folder.id ? { ...candidate, name } : candidate)),
  );
}

/**
 * Threads keep the deleted folder's tag, which then matches nothing, so they return to their
 * usual places and a folder made again under the same id would get them back.
 */
export function deleteThreadFolder(folder: ThreadFolder): void {
  Dialog.confirm({
    title: m(msg("Delete {name}?", { name: folder.name })),
    message: m(msg("Its threads go back to their usual places. No thread is deleted.")),
    confirmText: m(msg("Delete folder")),
    destructive: true,
    onConfirm: () => {
      void writeFolders((current) => current.filter((candidate) => candidate.id !== folder.id));
    },
  });
}

/** Applies a Move to folder pick: an existing folder, no folder, or a new one named now. */
export async function applyMoveToFolderChoice(
  threads: ReadonlyArray<FolderThread>,
  choice: MoveToFolderChoice,
): Promise<boolean> {
  if (choice.kind === "new") {
    const folder = await createThreadFolder();
    return folder === null ? false : moveThreadsToFolder(threads, folder.id);
  }
  return moveThreadsToFolder(threads, choice.kind === "folder" ? choice.folderId : null);
}
