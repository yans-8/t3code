import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { Columns2Icon } from "lucide-react";

import { composerCompareAtom, startComparePick } from "../compareModels";
import { useComposerHandleContext } from "../composerHandleContext";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { ITEM_ICON_CLASS, type CommandPaletteActionItem } from "./CommandPalette.logic";

/** "Compare next message with…": opens the composer's model picker to choose the second model. */
export function useCommandPaletteCompareItem(
  /** The server thread on screen; comparing needs one, so null hides the item. */
  threadRef: ScopedThreadRef | null,
): CommandPaletteActionItem | null {
  const gt = useGT();
  const composerHandleRef = useComposerHandleContext();
  if (threadRef === null) return null;
  return {
    kind: "action",
    value: "action:compare-next-message",
    searchTerms: ["compare", "model", "both", "second", "versus", "side by side"],
    title: gt("Compare next message with…"),
    description: gt("Runs the message on both models."),
    icon: <Columns2Icon className={ITEM_ICON_CLASS} />,
    run: async () => {
      appAtomRegistry.update(composerCompareAtom(scopedThreadKey(threadRef)), startComparePick);
      // The palette closes first; a popover opened in the same frame would close with it.
      requestAnimationFrame(() => composerHandleRef?.current?.openModelPicker());
    },
  };
}
