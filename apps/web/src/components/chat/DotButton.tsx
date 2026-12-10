import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { useGT } from "gt-react";
import { CircleDotIcon } from "lucide-react";
import { useEffect, useEffectEvent } from "react";

import { canOpenLinksInApp } from "~/browser/browserLinkTarget";
import { openUrlInPreview } from "~/browser/openFileInPreview";
import { isMacPlatform } from "~/lib/utils";
import { useThreadPreviewState } from "~/previewStateStore";
import { useRightPanelStore } from "~/rightPanelStore";
import { previewEnvironment } from "~/state/preview";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { toastManager } from "../ui/toast";

// ChatGPT redirects this to the signed-in account's own Dot.
export const DOT_URL = "https://chatgpt.com/dots";

function isDotUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  return /^https:\/\/chatgpt\.com\/dots(?:[/?#]|$)/i.test(url);
}

/** Opens or toggles ChatGPT's Dot in the built-in browser beside the thread; hidden where that browser is unavailable. */
export function DotButton({ threadRef }: { threadRef: ScopedThreadRef }) {
  const gt = useGT();
  const openPreview = useAtomCommand(previewEnvironment.open, { reportFailure: false });
  const available = canOpenLinksInApp(threadRef);
  const threadKey = scopedThreadKey(threadRef);
  const previewState = useThreadPreviewState(threadRef);
  const panelState = useRightPanelStore((state) => state.byThreadKey[threadKey]);
  const existingDotTab = Object.values(previewState.sessions).find(
    (session) => session.navStatus._tag !== "Idle" && isDotUrl(session.navStatus.url),
  );
  const dotActive = Boolean(
    existingDotTab &&
    panelState?.isOpen &&
    panelState.activeSurfaceId === `browser:${existingDotTab.tabId}`,
  );

  const toggleDot = useEffectEvent(async () => {
    if (!available) return;
    if (dotActive) {
      useRightPanelStore.getState().close(threadRef);
      return;
    }
    if (existingDotTab) {
      useRightPanelStore.getState().openBrowser(threadRef, existingDotTab.tabId);
      return;
    }
    const result = await openUrlInPreview({ threadRef, url: DOT_URL, openPreview });
    if (isAtomCommandInterrupted(result) || result._tag === "Success") return;
    console.error(squashAtomCommandFailure(result));
    toastManager.add({ type: "error", title: gt`Couldn't open Dot` });
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- binds Cmd+Shift+. (Ctrl+Shift+.) to toggle Dot beside the active thread
  useEffect(() => {
    if (!available) return;
    const isMac = isMacPlatform(navigator.platform);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || event.isComposing) return;
      if (event.altKey || !event.shiftKey) return;
      const primaryMod = isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
      if (!primaryMod) return;
      if (event.code !== "Period" && event.key !== "." && event.key !== ">") return;
      event.preventDefault();
      void toggleDot();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [available]);

  if (!available) return null;
  const isMac = isMacPlatform(navigator.platform);
  const shortcutLabel = isMac ? "⌘⇧." : "Ctrl+Shift+.";
  const label = dotActive ? gt`Close Dot` : gt`Open Dot beside this thread`;
  return (
    <SharedTooltipTrigger
      render={
        <Button
          aria-label={label}
          aria-pressed={dotActive}
          className="shrink-0"
          onClick={() => void toggleDot()}
          size="xs"
          variant={dotActive ? "secondary" : "ghost-muted"}
        />
      }
      label={`${label} (${shortcutLabel})`}
      side="bottom"
    >
      <CircleDotIcon aria-hidden="true" className="size-3.5" />
      {gt({ context: "button: opens ChatGPT's Dot agent in the built-in browser" })`Dot`}
    </SharedTooltipTrigger>
  );
}
