import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  planThreadFolderDrop,
  planThreadFolderMove,
  tagsAfterThreadFolderMove,
} from "@t3tools/client-runtime/state/thread-folders";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { MAX_THREAD_FOLDERS, type ThreadFolder } from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import { msg, part, plural } from "gt-react";

import { requestThreadFolderName } from "../components/ThreadFolderNameDialog";
import { stackedThreadToast, toastManager } from "../components/ui/toast";
import { m } from "../i18n/messages";
import { randomUUID } from "../lib/utils";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { primaryServerSettingsAtom } from "../state/server";
import { threadEnvironment } from "../state/threads";
import { useOrchestrationCommand } from "../state/use-orchestration-command";
import { usePrimarySettingsAvailable, useUpdatePrimarySettings } from "./useSettings";

type FolderThread = Pick<EnvironmentThreadShell, "environmentId" | "id" | "source">;

function currentFolders(): ReadonlyArray<ThreadFolder> {
  return appAtomRegistry.get(primaryServerSettingsAtom).threadFolders;
}

/**
 * Personal sidebar folders. The list is a shared server setting, so it follows the user to
 * every linked environment; a thread joins a folder through a tag on the thread itself.
 */
export function useThreadFolders() {
  const folders = useAtomValue(primaryServerSettingsAtom).threadFolders;
  const available = usePrimarySettingsAvailable();
  const updateSettings = useUpdatePrimarySettings();
  const setThreadTag = useOrchestrationCommand(threadEnvironment.setTag, {
    reportFailure: false,
  });

  const writeFolders = (next: ReadonlyArray<ThreadFolder>) =>
    updateSettings({ threadFolders: [...next] });

  const moveThreads = async (threads: ReadonlyArray<FolderThread>, folderId: string | null) => {
    const results = await Promise.all(
      threads.map(async (thread) => {
        for (const change of planThreadFolderMove(thread.source.tags, folderId)) {
          const result = await setThreadTag({
            environmentId: thread.environmentId,
            input: { threadId: thread.id, ...change },
          });
          if (result._tag === "Failure") return result;
        }
        return null;
      }),
    );
    const failure = results.find((result) => result !== null && !isAtomCommandInterrupted(result));
    if (failure == null) return true;
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title: m(msg("Could not move threads")),
        description:
          thrownErrorMessage(squashAtomCommandFailure(failure), m) ?? m(msg("An error occurred.")),
      }),
    );
    return false;
  };

  /** A drag-and-drop move: skips threads already there and offers Undo. Null is no folder. */
  const dropThreadsOnFolder = async (
    threads: ReadonlyArray<FolderThread>,
    folderId: string | null,
  ) => {
    const folders = currentFolders();
    const target = folderId === null ? null : folders.find((folder) => folder.id === folderId);
    if (target === undefined) return;
    const plan = planThreadFolderDrop(
      threads,
      new Set(folders.map((folder) => folder.id)),
      folderId,
    );
    if (plan.length === 0) return;
    if (
      !(await moveThreads(
        plan.map((entry) => entry.thread),
        folderId,
      ))
    )
      return;
    const count = plan.length;
    toastManager.add({
      type: "success",
      title:
        target === null
          ? m(
              msg`${plural(
                { count },
                {
                  one: part`Removed ${{ count }} thread from its folder`,
                  other: part`Removed ${{ count }} threads from their folders`,
                },
              )}`,
            )
          : m(
              msg`${plural(
                { count },
                {
                  one: part`Moved ${{ count }} thread to ${{ name: target.name }}`,
                  other: part`Moved ${{ count }} threads to ${{ name: target.name }}`,
                },
              )}`,
            ),
      actionProps: {
        children: m(msg("Undo")),
        onClick: () => {
          const groups = new Map<string | null, FolderThread[]>();
          for (const { thread, from } of plan) {
            const moved = {
              ...thread,
              source: {
                ...thread.source,
                tags: tagsAfterThreadFolderMove(thread.source.tags, folderId),
              },
            };
            groups.set(from, [...(groups.get(from) ?? []), moved]);
          }
          for (const [from, group] of groups) void moveThreads(group, from);
        },
      },
    });
  };

  /** Asks for a name and adds the folder; null when the user cancels. */
  const createFolder = async (): Promise<ThreadFolder | null> => {
    if (currentFolders().length >= MAX_THREAD_FOLDERS) {
      toastManager.add({
        type: "warning",
        title: m(msg("Folder limit reached")),
        description: m(msg("Delete a folder to make room for another.")),
      });
      return null;
    }
    const name = await requestThreadFolderName("create");
    if (name === null) return null;
    const folder = { id: randomUUID(), name };
    writeFolders([...currentFolders(), folder]);
    return folder;
  };

  const createFolderWithThreads = async (threads: ReadonlyArray<FolderThread>) => {
    const folder = await createFolder();
    if (folder !== null) await moveThreads(threads, folder.id);
  };

  const renameFolder = async (folderId: string) => {
    const folder = currentFolders().find((candidate) => candidate.id === folderId);
    if (folder === undefined) return;
    const name = await requestThreadFolderName("rename", folder.name);
    if (name === null || name === folder.name) return;
    writeFolders(
      currentFolders().map((candidate) =>
        candidate.id === folderId ? { ...candidate, name } : candidate,
      ),
    );
  };

  const reorderFolders = (fromId: string, toId: string, placement: "before" | "after") => {
    if (fromId === toId) return false;
    const before = currentFolders();
    const folder = before.find((candidate) => candidate.id === fromId);
    const next = before.filter((candidate) => candidate.id !== fromId);
    const targetIndex = next.findIndex((candidate) => candidate.id === toId);
    if (folder === undefined || targetIndex === -1) return false;
    next.splice(targetIndex + (placement === "after" ? 1 : 0), 0, folder);
    if (next.every((candidate, index) => candidate === before[index])) return false;
    writeFolders(next);
    return true;
  };

  // Threads keep the deleted folder's tag, which matches nothing, so Undo brings every
  // member back, archived and unloaded ones included.
  const deleteFolder = (folderId: string) => {
    const before = currentFolders();
    const index = before.findIndex((candidate) => candidate.id === folderId);
    if (index === -1) return;
    const folder = before[index]!;
    writeFolders(before.filter((candidate) => candidate.id !== folderId));
    toastManager.add({
      type: "success",
      title: m(msg`Deleted folder ${{ name: folder.name }}`),
      description: m(msg("Its threads are back in their usual places.")),
      actionProps: {
        children: m(msg("Undo")),
        onClick: () => {
          const now = currentFolders();
          if (now.some((candidate) => candidate.id === folderId)) return;
          writeFolders([...now.slice(0, index), folder, ...now.slice(index)]);
        },
      },
    });
  };

  return {
    folders,
    available,
    moveThreads,
    dropThreadsOnFolder,
    createFolder,
    createFolderWithThreads,
    renameFolder,
    reorderFolders,
    deleteFolder,
  };
}
