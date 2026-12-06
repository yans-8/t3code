const TARGET_ATTRIBUTE = "data-sidebar-folder-drop";
const OVER_ATTRIBUTE = "data-sidebar-folder-over";

/** Marks a folder as a drop target; the value is the folder id, empty for no folder. */
export function folderDropTargetProps(folderId: string | null) {
  return { [TARGET_ATTRIBUTE]: folderId ?? "" } as const;
}

export interface FolderDropTarget {
  readonly element: HTMLElement;
  readonly folderId: string | null;
}

export function folderDropTargetAt(point: { x: number; y: number }): FolderDropTarget | null {
  const element = document
    .elementFromPoint(point.x, point.y)
    ?.closest<HTMLElement>(`[${TARGET_ATTRIBUTE}]`);
  if (!element) return null;
  return { element, folderId: element.getAttribute(TARGET_ATTRIBUTE) || null };
}

let over: HTMLElement | null = null;

/**
 * Highlights the target under the pointer when dropping there would change something. The
 * check runs when the target changes, not on every move.
 */
export function hoverFolderDropTarget(
  point: { x: number; y: number },
  wouldMove: (folderId: string | null) => boolean,
) {
  const target = folderDropTargetAt(point);
  if (target?.element === over) return;
  over?.removeAttribute(OVER_ATTRIBUTE);
  over = target !== null && wouldMove(target.folderId) ? target.element : null;
  over?.setAttribute(OVER_ATTRIBUTE, "true");
}

export function clearFolderDropHover() {
  over?.removeAttribute(OVER_ATTRIBUTE);
  over = null;
}
