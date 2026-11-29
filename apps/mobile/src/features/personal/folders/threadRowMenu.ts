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
import { AsyncResult, Atom } from "effect/reactivity";
import { msg } from "gt-react-native";

import { m, type MessageResolver } from "../../../i18n/messages";
import { mobilePreferencesAtom } from "../../../state/preferences";
import { personalClientSettingsAtom } from "../host-client-settings";
import { threadFoldersAtom } from "./threadFolderActions";

const EMPTY_LAYOUT: ThreadMenuLayout = { order: [], hidden: [] };

function sameStringArray(left: ReadonlyArray<string>, right: ReadonlyArray<string>): boolean {
  if (left === right) return true;
  if (left.length !== right.length) return false;
  for (let i = 0; i < left.length; i += 1) {
    if (left[i] !== right[i]) return false;
  }
  return true;
}

function sameMenuLayout(left: ThreadMenuLayout, right: ThreadMenuLayout): boolean {
  return (
    left === right ||
    (sameStringArray(left.order, right.order) && sameStringArray(left.hidden, right.hidden))
  );
}

function sameFolders(
  left: ReadonlyArray<ThreadFolder>,
  right: ReadonlyArray<ThreadFolder>,
): boolean {
  if (left === right) return true;
  if (left.length !== right.length) return false;
  for (let i = 0; i < left.length; i += 1) {
    if (left[i]!.id !== right[i]!.id || left[i]!.name !== right[i]!.name) return false;
  }
  return true;
}

let cachedMenuLayout: ThreadMenuLayout = EMPTY_LAYOUT;
const stableThreadMenuLayoutAtom = Atom.make((get): ThreadMenuLayout => {
  const preferences = get(mobilePreferencesAtom);
  const host = get(personalClientSettingsAtom);
  const saved = AsyncResult.isSuccess(preferences) ? preferences.value : undefined;
  const next = saved?.threadMenuLayout ?? host.threadMenuLayout ?? EMPTY_LAYOUT;
  if (sameMenuLayout(cachedMenuLayout, next)) return cachedMenuLayout;
  cachedMenuLayout = next;
  return next;
}).pipe(Atom.withLabel("mobile:personal:stable-thread-menu-layout"));

let cachedFolders: ReadonlyArray<ThreadFolder> = [];
const stableThreadFoldersAtom = Atom.make((get): ReadonlyArray<ThreadFolder> => {
  const next = get(threadFoldersAtom);
  if (sameFolders(cachedFolders, next)) return cachedFolders;
  cachedFolders = next;
  return next;
}).pipe(Atom.withLabel("mobile:personal:stable-thread-folders"));

/** Stable references across unrelated preference or server config writes without per-row serialization. */
export function useThreadRowMenuLayout(): ThreadMenuLayout {
  return useAtomValue(stableThreadMenuLayoutAtom);
}

export function useThreadRowFolders(): ReadonlyArray<ThreadFolder> {
  return useAtomValue(stableThreadFoldersAtom);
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
