import { createContext } from "react";
import type { ScrollView } from "react-native";
import type { AnimatedRef, SharedValue } from "react-native-reanimated";

/**
 * The conversation's scroll view, so a chat table can pin its header row to the visible top.
 * `scrollY` changes on the UI thread with every scroll frame; tables measure themselves against
 * `scrollRef` plus `topInset` (the bar the feed lays content under).
 */
export interface ChatTableStickyFeed {
  readonly scrollRef: AnimatedRef<ScrollView>;
  readonly scrollY: SharedValue<number>;
  readonly topInset: SharedValue<number>;
}

export const ChatTableStickyContext = createContext<ChatTableStickyFeed | null>(null);

/** How far the header row moves down so it sits at `visibleTop` without leaving its table. */
export function chatTableHeaderOffset(
  visibleTop: number,
  tableTop: number,
  tableHeight: number,
  headerHeight: number,
): number {
  "worklet";
  return Math.min(Math.max(0, tableHeight - headerHeight), Math.max(0, visibleTop - tableTop));
}
