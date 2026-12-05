export const THREAD_FEED_MAINTAIN_SCROLL_AT_END = {
  animated: false,
  on: { dataChange: true, itemLayout: true, layout: true },
} as const;

// Re-arm end following only at the end itself: a release short of it, such as pulling to
// load earlier activity, must not snap back to the end.
export const THREAD_FEED_MAINTAIN_SCROLL_AT_END_THRESHOLD = 0;

/**
 * How far past the end the reader must be before a held reply counts as having left the end.
 * Rows measuring in and the post-send settle move the end by a few points without the reader.
 */
export const REPLY_HOLD_LEFT_END_PX = 48;

/**
 * Whether a new reply holds at its start instead of following the end: the desktop's "Stay at
 * the start of the reply" setting, for the turn the feed anchored after a send, until the reader
 * comes back to the end once.
 */
export function holdsReplyStart(
  replyScroll: "follow" | "start",
  anchorMessageId: string | null,
  releasedAnchorMessageId: string | null,
): boolean {
  return (
    replyScroll === "start" &&
    anchorMessageId !== null &&
    anchorMessageId !== releasedAnchorMessageId
  );
}

/**
 * One end report while a reply holds at its start. The reply growing past the screen leaves the
 * end; reaching the end again after that, by scrolling or Scroll to end, releases the hold so the
 * list follows the end once more.
 */
export function replyHoldStep(
  leftEnd: boolean,
  metrics: { readonly distanceFromEnd: number; readonly isAtEnd: boolean },
): { readonly leftEnd: boolean; readonly release: boolean } {
  if (metrics.distanceFromEnd > REPLY_HOLD_LEFT_END_PX) return { leftEnd: true, release: false };
  return { leftEnd, release: leftEnd && metrics.isAtEnd };
}
