import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { useEffect } from "react";

import { consumeContinuationComposerFocus } from "../../continuationUiState";
import { restoreFocusOnThreadEnter } from "../../lib/terminalFocus";

/** Restores thread focus as soon as the composer mounts. */
export function useFocusComposerOnThreadOpen(
  threadRef: ScopedThreadRef | null,
  root: HTMLElement | null,
  enabled: boolean,
  terminalOpen: boolean,
  focusComposer: () => void,
) {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- restores DOM focus on thread entry and after the drawer opens or closes
  useEffect(() => {
    if (!threadRef || !enabled || !root) return;
    return restoreFocusOnThreadEnter(threadRef, {
      root,
      focusComposer: () => {
        if (consumeContinuationComposerFocus(scopedThreadKey(threadRef))) {
          focusComposer();
          return;
        }
        // Preserve focus placed by keyboard navigation, an inline rename, or the draft project picker trigger.
        if (
          root.ownerDocument.activeElement?.matches(
            '[data-sidebar-row] input, [data-sidebar-row][aria-current="page"]:focus-visible, [data-draft-project-trigger]',
          )
        )
          return;
        focusComposer();
      },
    });
  }, [
    threadRef,
    root,
    enabled,
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Drawer visibility changes also restore focus after explicit open/close actions.
    terminalOpen,
    focusComposer,
  ]);
}
