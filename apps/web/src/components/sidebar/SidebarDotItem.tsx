import { useGT } from "gt-react";
import { useEffect, useEffectEvent } from "react";

import { isMacPlatform } from "~/lib/utils";
import { SidebarMenuButton, SidebarMenuItem } from "../ui/sidebar";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { toastManager } from "../ui/toast";

// ChatGPT redirects this to the signed-in account's own Dot.
const DOT_URL = "https://chatgpt.com/dots";

/** Dot is an assistant for everything, not one thread. On the Mac it lives in the menu bar
 * (Control+Option+Period from any app, plus Shift to start a call); this footer button and
 * Cmd+Shift+. inside T3 show the same panel. Web builds open a tab. */
export function SidebarDotItem() {
  const gt = useGT();

  const openDot = useEffectEvent(() => {
    const bridge = window.desktopBridge;
    if (bridge?.openDotWindow) {
      bridge.openDotWindow().catch((error: unknown) => {
        console.error(error);
        toastManager.add({ type: "error", title: gt`Couldn't open Dot` });
      });
      return;
    }
    window.open(DOT_URL, "_blank", "noopener");
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- binds Cmd+Shift+. (Ctrl+Shift+.) to open Dot from anywhere in the app
  useEffect(() => {
    const isMac = isMacPlatform(navigator.platform);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || event.isComposing) return;
      if (event.altKey || !event.shiftKey) return;
      const primaryMod = isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
      if (!primaryMod) return;
      if (event.code !== "Period" && event.key !== "." && event.key !== ">") return;
      event.preventDefault();
      openDot();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const shortcutLabel = isMacPlatform(navigator.platform)
    ? // The period key is spelled out: a bare "." reads as punctuation next to a separator (Yan, 2026-12-10).
      "⌘⇧ Period in T3, ⌃⌥ Period from any app"
    : "Ctrl+Shift+Period";
  const label = gt({
    context: "sidebar button: opens ChatGPT's Dot agent in the menu-bar panel",
  })`Dot`;
  return (
    <SidebarMenuItem className="shrink-0">
      <SharedTooltipTrigger
        render={<SidebarMenuButton aria-label={label} onClick={openDot} size="icon" />}
        label={`${label}: ${shortcutLabel}`}
      >
        {/* A solid dot, the product's name, sized to the neighbouring 16px icons. */}
        <span aria-hidden="true" className="flex size-4 shrink-0 items-center justify-center">
          <span className="size-2.5 rounded-full bg-current" />
        </span>
      </SharedTooltipTrigger>
    </SidebarMenuItem>
  );
}
