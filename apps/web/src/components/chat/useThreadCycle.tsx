import { useEffect, useEffectEvent, useRef } from "react";

import { isCommandPaletteOpen } from "../../commandPaletteBus";
import { isModelPickerOpen } from "../../modelPickerVisibility";
import { TYPE_TO_FOCUS_FLOATING_LAYER_SELECTOR } from "./composerFocusRedirect";

export function isThreadNavigationOverlayOpen(): boolean {
  return (
    isCommandPaletteOpen() ||
    isModelPickerOpen() ||
    document.querySelector(TYPE_TO_FOCUS_FLOATING_LAYER_SELECTOR) !== null
  );
}

export function ThreadCycle({
  keys,
  currentKey,
  onSelect,
  enabled = true,
}: {
  readonly keys: readonly string[];
  readonly currentKey: string | null;
  readonly onSelect: (key: string) => void;
  readonly enabled?: boolean;
}) {
  const selectedDuringHold = useRef<string | null>(null);
  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (
      event.defaultPrevented ||
      event.isComposing ||
      event.key !== "Tab" ||
      !event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      keys.length === 0 ||
      isThreadNavigationOverlayOpen()
    ) {
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    const from = keys.findIndex((key) => key === (selectedDuringHold.current ?? currentKey));
    const delta = event.shiftKey ? -1 : 1;
    const index =
      from === -1
        ? event.shiftKey
          ? keys.length - 1
          : 0
        : (from + delta + keys.length) % keys.length;
    const target = keys[index];
    if (target === undefined) return;
    selectedDuringHold.current = target;
    onSelect(target);
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- owns the Ctrl+Tab chord while this thread list is active
  useEffect(() => {
    if (!enabled) return;
    const clear = () => {
      selectedDuringHold.current = null;
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (!event.ctrlKey || event.key === "Escape") clear();
    };
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("keyup", onKeyUp, true);
    window.addEventListener("blur", clear);
    return () => {
      clear();
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("keyup", onKeyUp, true);
      window.removeEventListener("blur", clear);
    };
  }, [enabled]);

  return null;
}
