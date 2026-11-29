import { useAtomValue } from "@effect/atom-react";
import {
  applyThreadMenuLayout,
  touchThreadMenuLayout,
} from "@t3tools/client-runtime/personal/thread-menu-layout";
import {
  MOVE_TO_NEW_FOLDER_ID,
  MOVE_TO_NO_FOLDER_ID,
  moveToFolderItemId,
  moveToFolderMenuState,
} from "@t3tools/client-runtime/state/thread-folders";
import type { ThreadFolder, ThreadMenuLayout } from "@t3tools/contracts";
import type { MenuAction } from "@react-native-menu/menu";
import { AsyncResult } from "effect/reactivity";
import { msg } from "gt-react-native";
import { useMemo } from "react";

import { m, type MessageResolver } from "../../../i18n/messages";
import { mobilePreferencesAtom } from "../../../state/preferences";
import { threadFoldersAtom } from "./threadFolderActions";

const EMPTY_LAYOUT_KEY = JSON.stringify({ order: [], hidden: [] });

/**
 * Rows read these through string keys: the preference store and server configs hand out new
 * objects on unrelated writes, and every row would re-render for each one.
 */
export function useThreadRowMenuLayout(): ThreadMenuLayout {
  const key = useAtomValue(mobilePreferencesAtom, (preferences) =>
    AsyncResult.isSuccess(preferences) && preferences.value.threadMenuLayout !== undefined
      ? JSON.stringify(preferences.value.threadMenuLayout)
      : EMPTY_LAYOUT_KEY,
  );
  return useMemo(() => JSON.parse(key) as ThreadMenuLayout, [key]);
}

export function useThreadRowFolders(): ReadonlyArray<ThreadFolder> {
  const key = useAtomValue(threadFoldersAtom, (folders) => JSON.stringify(folders));
  return useMemo(() => JSON.parse(key) as ReadonlyArray<ThreadFolder>, [key]);
}

/** The Move to folder choices for one thread: its folders, New folder, Remove from folder. */
export function buildMoveToFolderMenuActions(
  folders: ReadonlyArray<ThreadFolder>,
  tags: ReadonlyArray<string> | undefined,
  resolve: MessageResolver = m,
): MenuAction[] {
  const state = moveToFolderMenuState(folders, [{ source: { tags } }]);
  return [
    ...folders.map((folder): MenuAction => ({
      id: moveToFolderItemId(folder.id),
      title: folder.name,
      image: "folder",
      state: state?.currentFolderId === folder.id ? "on" : "off",
    })),
    { id: MOVE_TO_NEW_FOLDER_ID, title: resolve(msg("New folder…")), image: "folder.badge.plus" },
    ...(state?.anyInFolder === true
      ? [
          {
            id: MOVE_TO_NO_FOLDER_ID,
            title: resolve(msg("Remove from folder")),
            image: "folder.badge.minus",
          } satisfies MenuAction,
        ]
      : []),
  ];
}

export function buildMoveToFolderMenuItem(
  folders: ReadonlyArray<ThreadFolder>,
  tags: ReadonlyArray<string> | undefined,
  resolve: MessageResolver = m,
): MenuAction {
  return {
    id: "move-to-folder",
    title: resolve(msg("Move to folder")),
    image: "folder",
    subactions: buildMoveToFolderMenuActions(folders, tags, resolve),
  };
}

/** iOS scrolls a taller menu, and that scroll cancels press-drag-release selection. */
const TOP_LEVEL_LIMIT = 6;

/**
 * The long-press menu in the user's order (Archive, Move to folder and Snooze first until they
 * pick one), hidden items left out. On iOS the items past the first few go under More.
 */
export function layoutThreadRowMenu(
  actions: ReadonlyArray<MenuAction>,
  layout: ThreadMenuLayout,
  options: { readonly nested: boolean },
  resolve: MessageResolver = m,
): MenuAction[] {
  const laidOut = applyThreadMenuLayout(
    actions.map((action) => ({ ...action, id: action.id ?? "" })),
    touchThreadMenuLayout(layout),
  );
  // Delete stays last, below actions no slot names, such as Arrange.
  const ordered = [
    ...laidOut.filter((action) => action.id !== "delete"),
    ...laidOut.filter((action) => action.id === "delete"),
  ];
  if (!options.nested || ordered.length <= TOP_LEVEL_LIMIT + 1) return [...ordered];
  return [
    ...ordered.slice(0, TOP_LEVEL_LIMIT),
    {
      id: "more",
      title: resolve(msg("More", { $context: "menu that holds more thread actions" })),
      image: "ellipsis.circle",
      subactions: ordered.slice(TOP_LEVEL_LIMIT),
    },
  ];
}
