import type { ScopedThreadRef } from "@t3tools/contracts";
import type { HtmlRenderReference } from "@t3tools/shared/htmlRender";
import { useGT } from "gt-react";
import { PinIcon, PinOffIcon } from "lucide-react";

import { selectPinnedSurface, useRightPanelStore } from "../../rightPanelStore";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

/** Pins a reply to the right panel, or unpins it when it is the one pinned there. */
export function PinToSideButton({
  threadRef,
  itemId,
  htmlRender,
  overlay = false,
}: {
  threadRef: ScopedThreadRef;
  itemId: string;
  htmlRender?: HtmlRenderReference;
  /** Drawn over an HTML render rather than in a message's action row. */
  overlay?: boolean;
}) {
  const gt = useGT();
  const pinned = useRightPanelStore((state) => {
    const pin = selectPinnedSurface(state.byThreadKey, threadRef);
    return pin !== null && pin.threadId === threadRef.threadId && pin.itemId === itemId;
  });
  const label = pinned ? gt("Unpin from side") : gt("Pin to side");
  const toggle = () => {
    const panels = useRightPanelStore.getState();
    if (pinned) {
      panels.closeSurface(threadRef, "pinned");
      return;
    }
    panels.pinMessage(threadRef, {
      threadId: threadRef.threadId,
      itemId,
      ...(htmlRender === undefined ? {} : { htmlRender }),
    });
  };
  const Icon = pinned ? PinOffIcon : PinIcon;

  return (
    <SharedTooltipTrigger
      render={
        <Button
          type="button"
          size={overlay ? "icon-xs" : "xs"}
          variant={overlay ? "glass" : "ghost-muted"}
          aria-label={label}
          aria-pressed={pinned}
          onClick={toggle}
        />
      }
      label={label}
      {...(overlay ? { side: "left" as const } : {})}
    >
      <Icon className={overlay ? "size-3.5" : "size-3"} />
    </SharedTooltipTrigger>
  );
}
