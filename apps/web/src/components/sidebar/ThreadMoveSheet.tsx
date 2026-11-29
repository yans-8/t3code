import { T } from "gt-react";
import { CheckIcon, FolderIcon, FolderMinusIcon, FolderPlusIcon } from "lucide-react";
import type { ReactNode } from "react";

import { Sheet, SheetHeader, SheetPopup, SheetTitle } from "../ui/sheet";
import type {
  MoveToFolderChoice,
  MoveToFolderMenuState,
} from "@t3tools/client-runtime/state/thread-folders";

function MoveSheetOption(props: {
  readonly icon: ReactNode;
  readonly checked?: boolean;
  readonly onClick: () => void;
  readonly children: ReactNode;
}) {
  return (
    <button
      type="button"
      role="menuitemradio"
      aria-checked={props.checked === true}
      className="flex min-h-12 w-full items-center gap-3 rounded-lg px-3 text-left text-base active:bg-accent"
      onClick={props.onClick}
    >
      <span className="flex size-5 shrink-0 items-center justify-center text-muted-foreground">
        {props.icon}
      </span>
      <span className="min-w-0 flex-1 truncate">{props.children}</span>
      {props.checked ? <CheckIcon aria-hidden className="size-4 shrink-0 text-primary" /> : null}
    </button>
  );
}

/** Touch's "Move to folder": the user's folders, No folder and New folder, as a bottom sheet. */
export function ThreadMoveSheet(props: {
  /** Null keeps the sheet closed. */
  readonly menu: MoveToFolderMenuState | null;
  readonly onPick: (choice: MoveToFolderChoice) => void;
  readonly onClose: () => void;
}) {
  const { menu } = props;
  const pick = (choice: MoveToFolderChoice) => {
    props.onClose();
    props.onPick(choice);
  };
  return (
    <Sheet
      open={menu !== null}
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
    >
      <SheetPopup side="bottom" data-testid="thread-move-sheet">
        <SheetHeader>
          <SheetTitle>
            <T>Move to folder</T>
          </SheetTitle>
        </SheetHeader>
        {menu !== null ? (
          <div role="menu" className="flex max-h-[60vh] flex-col overflow-y-auto px-3 pb-safe">
            {menu.folders.map((folder) => (
              <MoveSheetOption
                key={folder.id}
                icon={<FolderIcon aria-hidden className="size-4" />}
                checked={menu.currentFolderId === folder.id}
                onClick={() => pick({ kind: "folder", folderId: folder.id })}
              >
                {folder.name}
              </MoveSheetOption>
            ))}
            <MoveSheetOption
              icon={<FolderMinusIcon aria-hidden className="size-4" />}
              checked={!menu.anyInFolder}
              onClick={() => pick({ kind: "none" })}
            >
              <T>No folder</T>
            </MoveSheetOption>
            <MoveSheetOption
              icon={<FolderPlusIcon aria-hidden className="size-4" />}
              onClick={() => pick({ kind: "new" })}
            >
              <T>New folder…</T>
            </MoveSheetOption>
            <div aria-hidden className="h-4 shrink-0" />
          </div>
        ) : null}
      </SheetPopup>
    </Sheet>
  );
}
