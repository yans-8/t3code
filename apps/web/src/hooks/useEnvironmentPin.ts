import type { ResolvedKeybindingsConfig } from "@t3tools/contracts";
import type { KeyboardEvent } from "react";

import { isProjectPinShortcut } from "../components/ProjectPinButton";

export function isPinnedSectionBoundary<T>(
  items: ReadonlyArray<T>,
  index: number,
  isPinned: (item: T) => boolean,
): boolean {
  if (index <= 0 || isPinned(items[index]!)) return false;
  for (let i = 0; i < index; i += 1) {
    if (!isPinned(items[i]!)) return false;
  }
  return true;
}

export function handleHighlightedPinKeyDown<T>(
  event: KeyboardEvent<HTMLElement>,
  keybindings: ResolvedKeybindingsConfig,
  items: ReadonlyArray<T>,
  getId: (item: T) => string,
  onToggle: (item: T) => void,
): void {
  if (!isProjectPinShortcut(event, keybindings)) return;
  const highlighted = event.currentTarget.querySelector<HTMLElement>(
    "[data-highlighted][data-pin-item-id]",
  );
  const itemId = highlighted?.dataset.pinItemId;
  const item = itemId ? items.find((candidate) => getId(candidate) === itemId) : undefined;
  if (!item) return;
  event.preventDefault();
  event.stopPropagation();
  onToggle(item);
}
