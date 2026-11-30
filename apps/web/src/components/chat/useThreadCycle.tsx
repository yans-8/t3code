import { useGT } from "gt-react";
import { useEffect, useEffectEvent, useState } from "react";
import { createPortal } from "react-dom";

import { isCommandPaletteOpen } from "../../commandPaletteBus";
import { cn } from "../../lib/utils";
import { isModelPickerOpen } from "../../modelPickerVisibility";

type ThreadCycleRow = { readonly key: string; readonly title: string };

/** Cycle immediately, optionally showing a companion list while Control is held. */
export function useThreadCycle({
  rows,
  currentKey,
  onSelect,
  enabled = true,
  showOverlay = true,
}: {
  readonly rows: readonly ThreadCycleRow[];
  readonly currentKey: string | null;
  readonly onSelect: (key: string) => void;
  readonly enabled?: boolean;
  readonly showOverlay?: boolean;
}) {
  const gt = useGT();
  const [previewKey, setPreviewKey] = useState<string | null>(null);
  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (
      event.defaultPrevented ||
      event.isComposing ||
      (event.target instanceof Element && event.target.closest("[data-thread-review]") !== null) ||
      event.key !== "Tab" ||
      !event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      rows.length === 0 ||
      isCommandPaletteOpen() ||
      isModelPickerOpen()
    ) {
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    const from = rows.findIndex((row) => row.key === (previewKey ?? currentKey));
    const delta = event.shiftKey ? -1 : 1;
    const index =
      from === -1
        ? event.shiftKey
          ? rows.length - 1
          : 0
        : (from + delta + rows.length) % rows.length;
    const target = rows[index];
    if (!target) return;
    setPreviewKey(target.key);
    onSelect(target.key);
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- listens for Ctrl-Tab and clears the switcher when Control is released or the window loses focus
  useEffect(() => {
    if (!enabled) return;
    const clear = () => setPreviewKey(null);
    const onKeyUp = (event: KeyboardEvent) => {
      if (!event.ctrlKey || event.key === "Escape") clear();
    };
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("keyup", onKeyUp, true);
    window.addEventListener("blur", clear);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("keyup", onKeyUp, true);
      window.removeEventListener("blur", clear);
    };
  }, [enabled]);

  const activeIndex = enabled && showOverlay ? rows.findIndex((row) => row.key === previewKey) : -1;
  if (activeIndex < 0) return null;
  const start = Math.max(0, Math.min(activeIndex - 2, rows.length - 5));
  const visible = rows.slice(start, start + 5);
  return createPortal(
    <div className="pointer-events-none fixed inset-x-4 top-12 z-50 mx-auto w-auto max-w-sm rounded-xl border border-border bg-popover p-1 text-popover-foreground shadow-lg">
      <div role="status" className="sr-only">
        {gt("{title}, {position} of {total}", {
          title: rows[activeIndex]?.title ?? "",
          position: activeIndex + 1,
          total: rows.length,
        })}
      </div>
      <ul aria-hidden className="m-0 list-none space-y-px p-0">
        {visible.map((row) => (
          <li
            key={row.key}
            className={cn(
              "truncate rounded-md px-2.5 py-1.5 text-sm text-muted-foreground",
              row.key === previewKey && "bg-accent font-medium text-accent-foreground",
            )}
          >
            {row.title}
          </li>
        ))}
      </ul>
    </div>,
    document.body,
  );
}

export function ThreadCycle(props: Parameters<typeof useThreadCycle>[0]) {
  return useThreadCycle(props);
}
