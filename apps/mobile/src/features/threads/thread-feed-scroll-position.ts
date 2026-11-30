export interface ThreadWorkGroupScrollPosition {
  readonly rowId: string;
  readonly offsetWithinRow: number;
  readonly scrollOffset: number;
}

export function resolveThreadWorkGroupInitialScroll(
  rows: ReadonlyArray<{ readonly id: string }>,
  position: ThreadWorkGroupScrollPosition | undefined,
) {
  const index = position ? rows.findIndex((row) => row.id === position.rowId) : -1;
  return index >= 0 && position ? { index, viewOffset: -position.offsetWithinRow } : undefined;
}

export function resolveThreadFeedSubmissionAnchor<AnchorId>(input: {
  readonly currentAnchorMessageId: AnchorId | null;
  readonly submittedMessageId: AnchorId;
  readonly hasStartedTurn: boolean;
  readonly hasUserMessage: boolean;
  readonly queuedMessageCount: number;
  readonly deliveryDeferred: boolean;
}): AnchorId | null {
  // Keeping the first message's anchor holds a short thread in place; a follow-up never anchors.
  if (input.currentAnchorMessageId !== null) {
    return input.currentAnchorMessageId;
  }

  if (input.deliveryDeferred || input.hasStartedTurn || input.hasUserMessage) {
    return null;
  }

  return input.queuedMessageCount > 0 ? null : input.submittedMessageId;
}

interface FeedLayout {
  readonly data: ReadonlyArray<{ readonly id: string }>;
  readonly start: number;
  readonly scroll: number;
  readonly positionByKey: (key: string) => number | undefined;
}

/** Read once on sheet presentation. Inserts above the same row move its return offset. */
export function captureFeedReturnOffset(before: FeedLayout) {
  const offset = before.scroll;
  const row = before.data[before.start]?.id;
  const top = row === undefined ? undefined : before.positionByKey(row);
  return (after: FeedLayout) => {
    if (row === undefined || top === undefined) return offset;
    return (after.positionByKey(row) ?? top) + (offset - top);
  };
}
