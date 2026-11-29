import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { ContextMenuSource, ThreadFolder } from "@t3tools/contracts";
import { ChevronDownIcon, FolderIcon, SquarePenIcon } from "lucide-react";
import { msg, T, useGT, useMessages, Var } from "gt-react";
import { memo, type ReactNode } from "react";

import { cn } from "~/lib/utils";
import { contextMenuSourceOf } from "../../contextMenuSource";
import type { SidebarProjectSnapshot } from "../../sidebarProjectGrouping";
import { useUiStateStore } from "../../uiStateStore";
import { resolveSidebarFolderDot, resolveThreadLastVisitedAt } from "../Sidebar.logic";
import { ProjectFavicon } from "../ProjectFavicon";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { folderDropTargetProps } from "./folderDropTarget";

const FOLDER_DOT_CLASS_NAME = {
  attention: "bg-warning",
  failed: "bg-error",
  unread: "bg-success",
  working: "bg-info",
} as const;

const FOLDER_DOT_LABEL = {
  attention: msg(", needs you", { $context: "project folder status, read after its name" }),
  failed: msg(", failed", { $context: "project folder status, read after its name" }),
  unread: msg(", done", { $context: "project folder status, read after its name" }),
  working: msg(", working", { $context: "project folder status, read after its name" }),
} as const;

/** The folder's sidebar tree row; its thread rows name it as their parent. */
export function sidebarFolderRowId(projectKey: string) {
  return `folder:${projectKey}`;
}

/** A personal folder's key in the shared folder open state and show-all set. */
export function sidebarPersonalFolderKey(folderId: string) {
  return `personal-folder:${folderId}`;
}

type FolderContextMenuHandler = (
  position: { x: number; y: number },
  source: ContextMenuSource,
) => void;

/**
 * A folder in the boring sidebar. It reads like a shelf header: a trailing count and
 * chevron, with the count only while closed and a status dot whenever hidden threads
 * need you.
 */
function SidebarFolder(props: {
  rowId: string;
  testId: string;
  icon: ReactNode;
  dropFolderId: string | null;
  label: string;
  collapsed: boolean;
  hiddenThreads: readonly EnvironmentThreadShell[];
  rows: readonly ReactNode[];
  onToggle: () => void;
  onContextMenu: FolderContextMenuHandler;
  action?: ReactNode;
}) {
  const m = useMessages();
  const { rowId, collapsed, hiddenThreads } = props;
  const localLastVisitedAtById = useUiStateStore((state) => state.threadLastVisitedAtById);
  const hasHiddenThreads = hiddenThreads.length > 0;
  const dot = hasHiddenThreads
    ? resolveSidebarFolderDot(
        hiddenThreads.map((thread) => ({
          ...thread,
          lastVisitedAt: resolveThreadLastVisitedAt(
            thread.lastVisitedAt,
            localLastVisitedAtById[
              scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id))
            ],
          ),
        })),
      )
    : null;
  const hasCount = collapsed && hiddenThreads.length > 0;
  const hasAction = props.action !== undefined;
  return (
    <li
      {...folderDropTargetProps(props.dropFolderId)}
      className="relative mt-2 list-none rounded-(--control-radius) first:mt-0 data-[sidebar-folder-over]:bg-sidebar-row-selected data-[sidebar-folder-over]:after:pointer-events-none data-[sidebar-folder-over]:after:absolute data-[sidebar-folder-over]:after:inset-0 data-[sidebar-folder-over]:after:z-20 data-[sidebar-folder-over]:after:rounded-[inherit] data-[sidebar-folder-over]:after:ring-1 data-[sidebar-folder-over]:after:ring-inset data-[sidebar-folder-over]:after:ring-primary/70"
    >
      <div data-testid={props.testId} className="group/project-folder relative">
        <button
          type="button"
          data-sidebar-row={rowId}
          aria-expanded={!collapsed}
          onClick={props.onToggle}
          onContextMenu={(event) => {
            event.preventDefault();
            props.onContextMenu({ x: event.clientX, y: event.clientY }, contextMenuSourceOf(event));
          }}
          className="flex h-8 w-full cursor-pointer items-center gap-2.5 rounded-(--control-radius) px-(--sidebar-row-content-inset) text-left outline-none hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          {props.icon}
          <span className="min-w-0 flex-1 truncate text-sm font-medium text-sidebar-foreground/90">
            {props.label}
          </span>
          {dot ? (
            <span className={cn("size-1.5 shrink-0 rounded-full", FOLDER_DOT_CLASS_NAME[dot])}>
              <span className="sr-only">{m(FOLDER_DOT_LABEL[dot])}</span>
            </span>
          ) : null}
          {/* Widens to the action button while it shows; empty, it also gives back its flex gap. */}
          <span
            className={cn(
              "flex min-w-0 shrink-0 justify-end",
              hasAction &&
                "group-hover/project-folder:min-w-4 group-has-[[data-sidebar-action-for]:focus]/project-folder:min-w-4 pointer-coarse:min-w-4",
              !hasCount &&
                (hasAction
                  ? "-ml-2.5 group-hover/project-folder:ml-0 group-has-[[data-sidebar-action-for]:focus]/project-folder:ml-0 pointer-coarse:ml-0"
                  : "-ml-2.5"),
            )}
          >
            {hasCount ? (
              <span
                className={cn(
                  "text-xs tabular-nums text-sidebar-muted-foreground",
                  hasAction &&
                    "group-hover/project-folder:invisible group-has-[[data-sidebar-action-for]:focus]/project-folder:invisible pointer-coarse:invisible",
                )}
              >
                {hiddenThreads.length}
              </span>
            ) : null}
          </span>
          <ChevronDownIcon
            aria-hidden
            className={cn(
              "size-3 shrink-0 text-sidebar-muted-foreground transition-transform",
              collapsed && "-rotate-90",
            )}
          />
        </button>
        {hasAction ? (
          // Sits over the count, which hides on hover or focus, and left of the chevron.
          <span className="absolute inset-y-0 right-6 flex items-center opacity-0 focus-within:opacity-100 group-hover/project-folder:opacity-100 pointer-coarse:opacity-100">
            {props.action}
          </span>
        ) : null}
      </div>
      {props.rows.length > 0 ? (
        <ul role="presentation" className="mt-px flex flex-col gap-px">
          {props.rows}
        </ul>
      ) : null}
    </li>
  );
}

/** A project folder in the boring sidebar, with a button that starts a thread in it. */
export const SidebarProjectFolderHeader = memo(function SidebarProjectFolderHeader(props: {
  group: SidebarProjectSnapshot;
  collapsed: boolean;
  hiddenThreads: readonly EnvironmentThreadShell[];
  children: readonly ReactNode[];
  onToggle: (group: SidebarProjectSnapshot) => void;
  onNewThread: (group: SidebarProjectSnapshot) => void;
  onContextMenu: (
    group: SidebarProjectSnapshot,
    position: { x: number; y: number },
    source: ContextMenuSource,
  ) => void;
}) {
  const gt = useGT();
  const { group } = props;
  const rowId = sidebarFolderRowId(group.projectKey);
  return (
    <SidebarFolder
      rowId={rowId}
      testId="sidebar-project-folder"
      dropFolderId={null}
      icon={<ProjectFavicon project={group} className="size-4 shrink-0" />}
      label={group.displayName}
      collapsed={props.collapsed}
      hiddenThreads={props.hiddenThreads}
      rows={props.children}
      onToggle={() => props.onToggle(group)}
      onContextMenu={(position, source) => props.onContextMenu(group, position, source)}
      action={
        <SharedTooltipTrigger
          render={
            <Button
              data-sidebar-action-for={rowId}
              size="icon-xs"
              variant="ghost-muted"
              aria-label={gt("New thread in {project}", { project: group.displayName })}
              onClick={() => props.onNewThread(group)}
            />
          }
          label={
            <>
              <T>
                New thread in <Var>{group.displayName}</Var>
              </T>
            </>
          }
        >
          <SquarePenIcon aria-hidden />
        </SharedTooltipTrigger>
      }
    />
  );
});

/** A folder the user made; its threads show here instead of under their project. */
export const SidebarPersonalFolderHeader = memo(function SidebarPersonalFolderHeader(props: {
  folder: ThreadFolder;
  collapsed: boolean;
  hiddenThreads: readonly EnvironmentThreadShell[];
  children: readonly ReactNode[];
  onToggle: (folderId: string) => void;
  onContextMenu: (
    folder: ThreadFolder,
    position: { x: number; y: number },
    source: ContextMenuSource,
  ) => void;
}) {
  const { folder } = props;
  return (
    <SidebarFolder
      rowId={sidebarFolderRowId(sidebarPersonalFolderKey(folder.id))}
      testId="sidebar-personal-folder"
      dropFolderId={folder.id}
      icon={<FolderIcon aria-hidden className="size-4 shrink-0 text-(--sidebar-icon-color)" />}
      label={folder.name}
      collapsed={props.collapsed}
      hiddenThreads={props.hiddenThreads}
      rows={props.children}
      onToggle={() => props.onToggle(folder.id)}
      onContextMenu={(position, source) => props.onContextMenu(folder, position, source)}
    />
  );
});
