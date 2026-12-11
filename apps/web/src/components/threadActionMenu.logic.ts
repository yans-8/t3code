import type {
  ContextMenuItem,
  KeybindingCommand,
  ThreadFolder,
  ThreadGroup,
  ThreadMenuLayout,
} from "@t3tools/contracts";
import type { SnoozePreset } from "@t3tools/client-runtime/state/thread-settled";
import { msg } from "gt-react";

import { m, type MessageResolver } from "../i18n/messages";

export type ThreadActionMenuId =
  | "find"
  | "review-project-updates"
  | "open-session-mode"
  | "popout"
  | "new-thread-on-branch"
  | "continue-in-new-thread"
  | "turn-into-project"
  | "project-settings"
  | "pin"
  | "unpin"
  | "settle"
  | "unsettle"
  | "auto-settle"
  | "auto-settle:enabled"
  | "auto-settle:disabled"
  | "snooze"
  | `snooze:${string}`
  | "unsnooze"
  | MoveToFolderMenuId
  | GroupMenuId
  | "rename"
  | "regenerate-title"
  | "mark-unread"
  | "organize"
  | "hand-off"
  | "share-guest"
  | "move-workspace"
  | "continue-elsewhere"
  | "copy"
  | "copy-path"
  | "copy-branch"
  | "copy-thread"
  | "copy-thread-id"
  | "archive"
  | "delete"
  | "customize-menu";

export type MoveToFolderMenuId = "move-to-folder" | `move-to-folder:${string}`;

const MOVE_TO_FOLDER_PREFIX = "move-to-folder:";
const NEW_FOLDER_ID = `${MOVE_TO_FOLDER_PREFIX}new` as const;
const NO_FOLDER_ID = `${MOVE_TO_FOLDER_PREFIX}none` as const;

export interface MoveToFolderMenuState {
  readonly folders: ReadonlyArray<ThreadFolder>;
  /** The one folder every target is in, checked in the menu; null when none or mixed. */
  readonly currentFolderId: string | null;
  /** Whether any target is in a folder, so "Remove from folder" has something to do. */
  readonly anyInFolder: boolean;
}

export function buildMoveToFolderMenuItem(
  state: MoveToFolderMenuState,
  label: string,
  resolve: MessageResolver = m,
): ContextMenuItem<MoveToFolderMenuId> {
  return {
    id: "move-to-folder",
    label,
    icon: "folder",
    children: [
      ...state.folders.map((folder) => ({
        id: `${MOVE_TO_FOLDER_PREFIX}${folder.id}` as const,
        label: folder.name,
        checked: folder.id === state.currentFolderId,
      })),
      {
        id: NEW_FOLDER_ID,
        label: resolve(msg("New folder…")),
        icon: "folder-plus",
        separatorBefore: state.folders.length > 0,
      },
      ...(state.anyInFolder
        ? [{ id: NO_FOLDER_ID, label: resolve(msg("Remove from folder")) }]
        : []),
    ],
  };
}

export type MoveToFolderChoice =
  | { readonly kind: "folder"; readonly folderId: string }
  | { readonly kind: "new" }
  | { readonly kind: "none" };

export function parseMoveToFolderChoice(id: string): MoveToFolderChoice | null {
  if (id === NEW_FOLDER_ID) return { kind: "new" };
  if (id === NO_FOLDER_ID) return { kind: "none" };
  if (!id.startsWith(MOVE_TO_FOLDER_PREFIX)) return null;
  const folderId = id.slice(MOVE_TO_FOLDER_PREFIX.length);
  return folderId.length === 0 ? null : { kind: "folder", folderId };
}

/** `group` opens the dialog. `group:<id>` joins that group. `groups` is the submenu itself. */
export type GroupMenuId = "groups" | "group" | `group:${string}` | "ungroup";

export type DraftActionMenuId =
  | "copy"
  | "copy-path"
  | "copy-branch"
  | "project-settings"
  | "discard";

export function buildDraftActionMenuItems(
  options: {
    readonly hasPath: boolean;
    readonly hasBranch: boolean;
    readonly hasProject: boolean;
  },
  resolve: MessageResolver = m,
): ReadonlyArray<ContextMenuItem<DraftActionMenuId>> {
  return [
    {
      id: "copy",
      label: resolve(msg({ context: "submenu of things to copy" })`Copy`),
      icon: "copy",
      disabled: !options.hasPath && !options.hasBranch,
      children: [
        ...(options.hasPath
          ? [
              {
                id: "copy-path" as const,
                label: resolve(msg({ context: "copy the file path" })`Path`),
                icon: "folder",
              },
            ]
          : []),
        ...(options.hasBranch
          ? [
              {
                id: "copy-branch" as const,
                label: resolve(msg({ context: "copy the git branch name" })`Branch`),
                icon: "git-branch",
              },
            ]
          : []),
      ],
    },
    ...(options.hasProject
      ? [
          {
            id: "project-settings" as const,
            label: resolve(msg("Project settings")),
            icon: "settings",
          },
        ]
      : []),
    {
      id: "discard",
      label: resolve(msg("Discard draft")),
      icon: "trash",
      destructive: true,
      separatorBefore: true,
    },
  ];
}

export interface ThreadActionMenuState {
  readonly canOperate: boolean;
  /** Settle, snooze and their undo stay available until the host denies the operate scope. */
  readonly canTriage?: boolean;
  readonly canFind?: boolean;
  /** Labs pop-out windows are on and this surface can open one. */
  readonly canPopout?: boolean;
  readonly isPoppedOut?: boolean;
  /** False where no inline title editor is rendered, such as sidebar search results. */
  readonly canRename?: boolean;
  readonly grouped?: boolean;
  /** The groups this thread can join. */
  readonly groups?: ReadonlyArray<ThreadGroup>;
  readonly branch: string | null;
  readonly isPinned: boolean;
  readonly isSettled: boolean;
  readonly autoSettleEnabled: boolean;
  readonly isSnoozed: boolean;
  readonly canSnoozeNow: boolean;
  readonly isRegeneratingTitle: boolean;
  /** Archive rejects attached providers, so disable it while running. */
  readonly isRunning: boolean;
  /** The server marks unread against the latest run's completion, so in-flight runs cannot be. */
  readonly hasCompletedRun: boolean;
  readonly supports: {
    readonly settlement: boolean;
    readonly autoSettleOptOut: boolean;
    readonly snooze: boolean;
    readonly pinning: boolean;
    readonly titleRegeneration: boolean;
  };
  readonly snoozePresets: ReadonlyArray<SnoozePreset>;
  /** Guest links need their own grant, so the caller checks it instead of `canOperate`. */
  readonly canShareWithGuest?: boolean;
  /** The thread's machine offers links, this client may move threads, and no move is under way. */
  readonly canContinueElsewhere?: boolean;
  readonly canMoveWorkspace?: boolean;
  /** A No project thread with its own folder, on a server that can promote it. */
  readonly canTurnIntoProject?: boolean;
  /** Null hides the item: the server cannot start a fork in a fresh session. */
  readonly continueInNewThread?: { readonly disabled: boolean } | null;
  /** Personal folders, offered where the sidebar shows them. */
  readonly folderMenu?: MoveToFolderMenuState | null;
  /** Offers opening the thread as a session mode coordinator. */
  readonly canOpenSessionMode?: boolean;
  /** Only for the open thread's menu: elsewhere these shortcuts would act on another thread. */
  readonly shortcutLabel?: (command: KeybindingCommand) => string | null;
}

/**
 * The sidebar row menu leaves out header-only actions such as Find and Auto-settle. Group choices
 * open the group dialog, which lists the groups itself.
 */
export type SidebarThreadMenuState = Omit<
  ThreadActionMenuState,
  "canFind" | "autoSettleEnabled" | "groups" | "supports"
> & {
  readonly supports: Omit<ThreadActionMenuState["supports"], "autoSettleOptOut">;
  /** Delete asks first only while the confirm setting is on, so only then does it read Delete…. */
  readonly confirmsDelete: boolean;
};

/**
 * Local navigation, read markers, and copying remain available to read-only clients. Organize and
 * Hand off are only submenus; their children decide.
 */
export function threadActionRequiresOperate(action: ThreadActionMenuId): boolean {
  return ![
    "find",
    "open-session-mode",
    "organize",
    "hand-off",
    "popout",
    "new-thread-on-branch",
    "project-settings",
    "mark-unread",
    "share-guest",
    "copy",
    "copy-path",
    "copy-branch",
    "copy-thread",
    "copy-thread-id",
    "customize-menu",
  ].includes(action);
}

/**
 * The server marks unread against the latest run's completion, and a stopped run never reads as
 * unread, so only a run that finished on its own can be marked unread.
 */
export function canMarkLatestRunUnread(
  run: { readonly status: string; readonly completedAt?: string | null } | null | undefined,
): boolean {
  return run?.completedAt != null && run.status !== "interrupted" && run.status !== "cancelled";
}

export function isThreadTriageAction(action: string): boolean {
  return (
    action === "settle" ||
    action === "unsettle" ||
    action === "snooze" ||
    action === "unsnooze" ||
    action.startsWith("snooze:")
  );
}

/** Lists the groups to join. With none to join, the entry opens the dialog for a new group. */
export function buildGroupMenuItems(
  state: {
    readonly grouped: boolean;
    readonly groups: ReadonlyArray<ThreadGroup>;
    readonly disabled?: boolean;
  },
  resolve: MessageResolver = m,
): ReadonlyArray<ContextMenuItem<GroupMenuId>> {
  const { grouped, groups } = state;
  const lock = state.disabled ? { disabled: true } : {};
  return [
    groups.length === 0
      ? {
          id: "group",
          label: grouped ? resolve(msg("Move to group…")) : resolve(msg("Add to group…")),
          icon: "list-tree",
          ...lock,
        }
      : {
          id: "groups",
          label: grouped ? resolve(msg("Move to group")) : resolve(msg("Add to group")),
          icon: "list-tree",
          ...lock,
          children: [
            ...groups.map((group) => ({
              id: `group:${group.id}` as const,
              label: group.name,
              ...lock,
            })),
            { id: "group", label: resolve(msg("New group…")), separatorBefore: true, ...lock },
          ],
        },
    ...(grouped
      ? [
          {
            id: "ungroup" as const,
            label: resolve(msg("Remove from group")),
            icon: "ungroup",
            ...lock,
          },
        ]
      : []),
  ];
}

/** Thread actions whose keyboard shortcut runs the same action on the open thread. */
export const THREAD_ACTION_SHORTCUTS: Partial<Record<ThreadActionMenuId, KeybindingCommand>> = {
  settle: "thread.settle",
  unsettle: "thread.settle",
  pin: "thread.pin",
  unpin: "thread.pin",
  archive: "thread.archive",
  unsnooze: "thread.snooze",
  "mark-unread": "thread.markUnread",
  "regenerate-title": "thread.regenerateTitle",
};

function withShortcutDetails(
  items: ReadonlyArray<ContextMenuItem<ThreadActionMenuId>>,
  shortcutLabel: ThreadActionMenuState["shortcutLabel"],
): ReadonlyArray<ContextMenuItem<ThreadActionMenuId>> {
  if (!shortcutLabel) return items;
  return items.map((item) => {
    const command = THREAD_ACTION_SHORTCUTS[item.id];
    const label = command ? shortcutLabel(command) : null;
    return label ? { ...item, detail: label } : item;
  });
}

function snoozeChildren(
  presets: ReadonlyArray<SnoozePreset>,
  resolve: MessageResolver,
): ReadonlyArray<ContextMenuItem<ThreadActionMenuId>> {
  return [
    ...presets.map((preset) => ({
      id: `snooze:${preset.id}` as const,
      label: preset.label,
      detail: preset.whenLabel,
    })),
    {
      id: "snooze:custom" as const,
      label: resolve(msg("Custom…")),
      separatorBefore: presets.length > 0,
    },
  ];
}

/** Thread identifiers first, then workspace details. */
function copyChildren(
  branch: string | null,
  resolve: MessageResolver,
): ReadonlyArray<ContextMenuItem<ThreadActionMenuId>> {
  return [
    { id: "copy-thread-id", label: resolve(msg("Thread ID")), icon: "hash" },
    {
      id: "copy-thread",
      label: resolve(msg({ context: "copy a link to the thread" })`Thread link`),
      icon: "message-square",
    },
    ...(branch
      ? [
          {
            id: "copy-branch" as const,
            label: resolve(msg({ context: "copy the git branch name" })`Branch`),
            icon: "git-branch",
            separatorBefore: true,
          },
        ]
      : []),
    {
      id: "copy-path",
      label: resolve(msg({ context: "copy the file path" })`Path`),
      icon: "folder",
      separatorBefore: !branch,
    },
  ];
}

/** Joins groups of items with a separator before each group after the first non-empty one. */
export function joinMenuGroups<T extends string>(
  groups: ReadonlyArray<ReadonlyArray<ContextMenuItem<T>>>,
): ReadonlyArray<ContextMenuItem<T>> {
  return groups
    .filter((group) => group.length > 0)
    .flatMap((group, index) =>
      group.map((item, itemIndex) =>
        index > 0 && itemIndex === 0 ? { ...item, separatorBefore: true } : item,
      ),
    );
}

/** A submenu, or its only entry shown directly so a single choice needs no extra step. */
function submenuOrSingle(
  item: ContextMenuItem<ThreadActionMenuId>,
  children: ReadonlyArray<ContextMenuItem<ThreadActionMenuId>>,
): ReadonlyArray<ContextMenuItem<ThreadActionMenuId>> {
  if (children.length <= 1) return children;
  return [{ ...item, children }];
}

/** Without the operate scope, disable what needs it. A submenu is disabled when all its entries are. */
function lockForReadOnly(
  items: ReadonlyArray<ContextMenuItem<ThreadActionMenuId>>,
  canTriage: boolean,
): ReadonlyArray<ContextMenuItem<ThreadActionMenuId>> {
  return items.map((item) => {
    const locked =
      threadActionRequiresOperate(item.id) && !(canTriage && isThreadTriageAction(item.id));
    if (locked) {
      return {
        ...item,
        disabled: true,
        ...(item.children
          ? { children: item.children.map((child) => ({ ...child, disabled: true })) }
          : {}),
      };
    }
    if (!item.children) return item;
    const children = lockForReadOnly(item.children, canTriage);
    return children.every((child) => child.disabled)
      ? { ...item, disabled: true, children }
      : { ...item, children };
  });
}

/**
 * The sidebar row menu: text only, in four groups (status, edit and organize, transfer and copy,
 * remove). Header-only actions such as New thread on branch and Auto-settle stay in the thread
 * header and command palette, and project settings and filters stay in the project controls.
 */
export function buildSidebarThreadMenuItems(
  state: SidebarThreadMenuState,
  resolve: MessageResolver = m,
): ReadonlyArray<ContextMenuItem<ThreadActionMenuId>> {
  const status: ReadonlyArray<ContextMenuItem<ThreadActionMenuId>> = [
    ...(state.supports.pinning
      ? [
          state.isPinned
            ? {
                id: "unpin" as const,
                label: resolve(msg({ context: "verb, unpin the thread" })`Unpin`),
              }
            : { id: "pin" as const, label: resolve(msg({ context: "verb, pin the thread" })`Pin`) },
        ]
      : []),
    ...(state.supports.snooze
      ? [
          state.isSnoozed
            ? {
                id: "unsnooze" as const,
                label: resolve(msg({ context: "verb, wake a snoozed thread" })`Wake`),
              }
            : {
                id: "snooze" as const,
                label: resolve(msg({ context: "verb, snooze the thread" })`Snooze`),
                disabled: !state.canSnoozeNow,
                children: snoozeChildren(state.snoozePresets, resolve),
              },
        ]
      : []),
    ...(state.supports.settlement
      ? [
          state.isSettled
            ? {
                id: "unsettle" as const,
                label: resolve(msg({ context: "verb, un-settle the thread" })`Un-settle`),
              }
            : {
                id: "settle" as const,
                label: resolve(msg({ context: "verb, settle the thread" })`Settle`),
              },
        ]
      : []),
    ...(state.hasCompletedRun && !state.isRunning
      ? [{ id: "mark-unread" as const, label: resolve(msg("Mark unread")) }]
      : []),
  ];
  const organize: ReadonlyArray<ContextMenuItem<ThreadActionMenuId>> = [
    ...(state.grouped !== undefined
      ? [
          {
            id: "group" as const,
            label: state.grouped ? resolve(msg("Move to group…")) : resolve(msg("Add to group…")),
          },
          ...(state.grouped
            ? [{ id: "ungroup" as const, label: resolve(msg("Remove from group")) }]
            : []),
        ]
      : []),
    ...(state.canMoveWorkspace
      ? [
          {
            id: "move-workspace" as const,
            label: resolve(msg("Move to project…")),
            disabled: state.isRunning,
          },
        ]
      : []),
    ...(state.canTurnIntoProject
      ? [
          {
            id: "turn-into-project" as const,
            label: resolve(msg("Turn into project")),
            disabled: state.isRunning,
          },
        ]
      : []),
  ];
  const handOff: ReadonlyArray<ContextMenuItem<ThreadActionMenuId>> = [
    ...(state.canContinueElsewhere
      ? [
          {
            id: "continue-elsewhere" as const,
            label: resolve(msg("Continue on another machine…")),
            // A move waits for nothing: the server refuses one while a turn runs.
            disabled: state.isRunning,
          },
        ]
      : []),
    ...(state.canShareWithGuest
      ? [{ id: "share-guest" as const, label: resolve(msg("Share with guest…")) }]
      : []),
  ];
  const groupedItems = joinMenuGroups([
    status,
    [
      {
        id: "rename",
        label: resolve(msg("Rename…")),
        disabled: state.canRename === false,
      },
      ...(state.supports.titleRegeneration
        ? [
            {
              id: "regenerate-title" as const,
              label: state.isRegeneratingTitle
                ? resolve(msg("Regenerating…"))
                : resolve(msg("Regenerate title")),
              disabled: state.isRegeneratingTitle,
            },
          ]
        : []),
      ...submenuOrSingle(
        {
          id: "organize",
          label: resolve(msg({ context: "submenu, organize the thread" })`Organize`),
        },
        organize,
      ),
    ],
    [
      ...(state.canPopout
        ? [
            {
              id: "popout" as const,
              label: state.isPoppedOut
                ? resolve(msg("Return to main window"))
                : resolve(msg("Pop out into window")),
            },
          ]
        : []),
      ...submenuOrSingle(
        {
          id: "hand-off",
          label: resolve(msg({ context: "submenu, move or share the thread" })`Hand off`),
        },
        handOff,
      ),
      {
        id: "copy",
        label: resolve(msg({ context: "submenu of things to copy" })`Copy`),
        children: copyChildren(state.branch, resolve).map(({ icon: _icon, ...child }) => child),
      },
    ],
    [
      {
        id: "archive",
        label: resolve(msg({ context: "verb, archive the thread" })`Archive`),
        disabled: state.isRunning,
      },
      {
        id: "delete",
        label: state.confirmsDelete
          ? resolve(msg({ context: "verb, delete the thread" })`Delete…`)
          : resolve(msg({ context: "verb, delete the thread" })`Delete`),
        destructive: true,
      },
    ],
  ]);
  const items = withShortcutDetails(groupedItems, state.shortcutLabel);
  return state.canOperate ? items : lockForReadOnly(items, state.canTriage === true);
}

export function buildThreadActionMenuItems(
  state: ThreadActionMenuState,
  resolve: MessageResolver = m,
): ReadonlyArray<ContextMenuItem<ThreadActionMenuId>> {
  const menuItems: ReadonlyArray<ContextMenuItem<ThreadActionMenuId>> = [
    ...(state.canFind
      ? [{ id: "find" as const, label: resolve(msg("Find in thread")), icon: "text-search" }]
      : []),
    ...(state.canOpenSessionMode
      ? [
          {
            id: "open-session-mode" as const,
            label: resolve(msg("Open in session mode")),
            icon: "message-square",
          },
        ]
      : []),
    ...(state.canPopout
      ? [
          state.isPoppedOut
            ? {
                id: "popout" as const,
                label: resolve(msg("Return to main window")),
                icon: "square-arrow-down-left",
              }
            : {
                id: "popout" as const,
                label: resolve(msg("Pop out into window")),
                icon: "square-arrow-out-up-right",
              },
        ]
      : []),
    ...(state.branch
      ? [
          {
            id: "new-thread-on-branch" as const,
            label: resolve(msg`New thread on ${{ branch: state.branch }}`),
            icon: "message-square-plus",
          },
        ]
      : []),
    ...(state.continueInNewThread
      ? [
          {
            id: "continue-in-new-thread" as const,
            label: resolve(msg("Continue in new thread")),
            icon: "message-square-plus",
            disabled: state.continueInNewThread.disabled,
          },
        ]
      : []),
    ...(state.supports.pinning
      ? [
          state.isPinned
            ? { id: "unpin" as const, label: resolve(msg("Unpin thread")), icon: "pin-off" }
            : { id: "pin" as const, label: resolve(msg("Pin thread")), icon: "pin" },
        ]
      : []),
    ...(state.supports.settlement
      ? [
          state.isSettled
            ? {
                id: "unsettle" as const,
                label: resolve(msg("Un-settle thread")),
                icon: "circle-check",
              }
            : { id: "settle" as const, label: resolve(msg("Settle thread")), icon: "circle-check" },
        ]
      : []),
    ...(state.supports.snooze
      ? [
          state.isSnoozed
            ? { id: "unsnooze" as const, label: resolve(msg("Wake thread")), icon: "clock" }
            : {
                id: "snooze" as const,
                label: resolve(msg({ context: "verb, snooze the thread" })`Snooze`),
                icon: "clock",
                disabled: !state.canSnoozeNow,
                children: snoozeChildren(state.snoozePresets, resolve),
              },
        ]
      : []),
    ...(state.folderMenu
      ? [buildMoveToFolderMenuItem(state.folderMenu, resolve(msg("Move to folder")), resolve)]
      : []),
    ...(state.grouped !== undefined
      ? buildGroupMenuItems({ grouped: state.grouped, groups: state.groups ?? [] }, resolve)
      : []),
    {
      id: "rename",
      label: resolve(msg("Rename thread")),
      icon: "pencil",
      disabled: state.canRename === false,
    },
    ...(state.supports.titleRegeneration
      ? [
          {
            id: "regenerate-title" as const,
            label: state.isRegeneratingTitle
              ? resolve(msg("Regenerating…"))
              : resolve(msg("Regenerate title")),
            icon: "refresh-cw",
            disabled: state.isRegeneratingTitle,
          },
        ]
      : []),
    ...(state.hasCompletedRun && !state.isRunning
      ? [{ id: "mark-unread" as const, label: resolve(msg("Mark unread")), icon: "mail-open" }]
      : []),
    ...(state.canShareWithGuest
      ? [{ id: "share-guest" as const, label: resolve(msg("Share with guest")), icon: "user-plus" }]
      : []),
    ...(state.canMoveWorkspace
      ? [
          {
            id: "move-workspace" as const,
            label: resolve(msg("Move to project…")),
            icon: "folder",
            disabled: state.isRunning,
          },
        ]
      : []),
    ...(state.canContinueElsewhere
      ? [
          {
            id: "continue-elsewhere" as const,
            label: resolve(msg("Continue on another machine…")),
            icon: "monitor-up",
            // A move waits for nothing: the server refuses one while a turn runs.
            disabled: state.isRunning,
          },
        ]
      : []),
    ...(state.canTurnIntoProject
      ? [
          {
            id: "turn-into-project" as const,
            label: resolve(msg("Turn into project")),
            icon: "folder-plus",
            disabled: state.isRunning,
          },
        ]
      : []),
    ...(state.supports.autoSettleOptOut
      ? [
          {
            id: "auto-settle" as const,
            label: resolve(msg("Auto-settle behavior")),
            icon: "timer",
            children: [
              {
                id: "auto-settle:enabled" as const,
                label: resolve(msg("Follow settings")),
                checked: state.autoSettleEnabled,
              },
              {
                id: "auto-settle:disabled" as const,
                label: resolve(msg({ context: "auto-settle never" })`Never`),
                checked: !state.autoSettleEnabled,
              },
            ],
          },
        ]
      : []),
    {
      id: "copy",
      label: resolve(msg({ context: "submenu of things to copy" })`Copy`),
      icon: "copy",
      children: copyChildren(state.branch, resolve),
    },
    { id: "project-settings", label: resolve(msg("Project settings")), icon: "settings" },
    {
      id: "archive",
      label: resolve(msg("Archive thread")),
      icon: "archive",
      disabled: state.isRunning,
    },
    {
      id: "delete",
      label: resolve(msg({ context: "verb, delete the thread" })`Delete`),
      destructive: true,
      icon: "trash",
    },
  ];
  const items = withShortcutDetails(orderDefaultThreadMenuItems(menuItems), state.shortcutLabel);
  return state.canOperate ? items : lockForReadOnly(items, state.canTriage === true);
}

const THREAD_MENU_GROUPS = [
  ["find", "open-session-mode", "new-thread-on-branch", "continue-in-new-thread"],
  ["rename", "regenerate-title", "pin", "settle", "snooze", "mark-unread", "move-to-folder"],
  ["copy", "share-guest"],
  ["move-workspace", "continue-elsewhere", "turn-into-project", "project-settings", "auto-settle"],
  ["archive", "delete"],
] as const;

/** Toggled pairs, such as pin and unpin, share a customizable slot. */
export type ThreadMenuSlot = (typeof THREAD_MENU_GROUPS)[number][number];

const THREAD_MENU_SLOTS: ReadonlyArray<ThreadMenuSlot> = THREAD_MENU_GROUPS.flat();

export const THREAD_MENU_SETTINGS_DESTINATION = {
  to: "/settings/appearance",
  hash: "thread-menu-layout",
  hashScrollIntoView: false,
  state: { settingsTargetHighlight: true },
} as const;

export function buildCustomizeThreadMenuItem(
  resolve: MessageResolver = m,
): ContextMenuItem<"customize-menu"> {
  return {
    id: "customize-menu",
    label: resolve(msg("Customize menu…")),
    icon: "settings",
    separatorBefore: true,
  };
}

/**
 * Rename can be moved but never hidden. Archive and delete can be hidden: the thread row has its
 * own archive button and the command palette keeps both (Yan, 2026-12-03).
 */
export const THREAD_MENU_ESSENTIAL_SLOTS: ReadonlySet<string> = new Set<ThreadMenuSlot>(["rename"]);

const SLOT_BY_ITEM_ID: Readonly<Record<string, string>> = {
  unpin: "pin",
  unsettle: "settle",
  unsnooze: "snooze",
};

function threadMenuSlot(id: string): string {
  return SLOT_BY_ITEM_ID[id] ?? id;
}

function orderDefaultThreadMenuItems(
  items: ReadonlyArray<ContextMenuItem<ThreadActionMenuId>>,
): ReadonlyArray<ContextMenuItem<ThreadActionMenuId>> {
  const bySlot = new Map(items.map((item) => [threadMenuSlot(item.id), item]));
  const ordered: Array<ContextMenuItem<ThreadActionMenuId>> = [];
  for (const slots of THREAD_MENU_GROUPS) {
    const groupStart = ordered.length;
    for (const slot of slots) {
      const item = bySlot.get(slot);
      if (item)
        ordered.push(
          ordered.length === groupStart && groupStart > 0
            ? { ...item, separatorBefore: true }
            : item,
        );
    }
  }
  return ordered;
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

/**
 * Reorders and filters the default menu. A separator sits between neighbors that came from
 * different default groups, so moving an item into another group's run follows that run.
 */
export function applyThreadMenuLayout<Id extends string>(
  items: ReadonlyArray<ContextMenuItem<Id>>,
  layout: ThreadMenuLayout | undefined,
): ReadonlyArray<ContextMenuItem<Id>> {
  if (layout === undefined || (layout.order.length === 0 && layout.hidden.length === 0)) {
    return items;
  }
  let group = 0;
  const entries = items.map((item, index) => {
    if (index > 0 && item.separatorBefore) group += 1;
    return { item, group, slot: threadMenuSlot(item.id) };
  });
  const rank = new Map(resolveThreadMenuSlotOrder(layout).map((slot, index) => [slot, index]));
  const rankOf = (slot: string) => rank.get(slot as ThreadMenuSlot) ?? Number.MAX_SAFE_INTEGER;
  const placed = entries
    .map((entry, index) => ({ entry, index }))
    .filter(({ entry }) => !isThreadMenuSlotHidden(layout, entry.slot))
    .toSorted((a, b) => rankOf(a.entry.slot) - rankOf(b.entry.slot) || a.index - b.index)
    .map(({ entry }) => entry);
  return placed.map(({ item, group: itemGroup }, index) => {
    const { separatorBefore: _separatorBefore, ...rest } = item;
    return index > 0 && placed[index - 1]!.group !== itemGroup
      ? { ...rest, separatorBefore: true }
      : rest;
  });
}
