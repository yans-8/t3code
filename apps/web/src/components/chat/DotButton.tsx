import type { ScopedThreadRef } from "@t3tools/contracts";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { useGT } from "gt-react";

import { canOpenLinksInApp } from "~/browser/browserLinkTarget";
import { openUrlInPreview } from "~/browser/openFileInPreview";
import { previewEnvironment } from "~/state/preview";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { toastManager } from "../ui/toast";

// ChatGPT redirects this to the signed-in account's own Dot.
export const DOT_URL = "https://chatgpt.com/dots";

/** Opens ChatGPT's Dot in the built-in browser beside the thread; hidden where that browser is unavailable. */
export function DotButton({ threadRef }: { threadRef: ScopedThreadRef }) {
  const gt = useGT();
  const openPreview = useAtomCommand(previewEnvironment.open, { reportFailure: false });
  if (!canOpenLinksInApp(threadRef)) return null;
  const label = gt`Open Dot beside this thread`;
  const open = async () => {
    const result = await openUrlInPreview({ threadRef, url: DOT_URL, openPreview });
    if (isAtomCommandInterrupted(result) || result._tag === "Success") return;
    console.error(squashAtomCommandFailure(result));
    toastManager.add({ type: "error", title: gt`Couldn't open Dot` });
  };
  return (
    <SharedTooltipTrigger
      render={
        <Button
          aria-label={label}
          className="shrink-0"
          onClick={() => void open()}
          size="xs"
          variant="ghost-muted"
        />
      }
      label={label}
      side="bottom"
    >
      {gt({ context: "button: opens ChatGPT's Dot agent in the built-in browser" })`Dot`}
    </SharedTooltipTrigger>
  );
}
