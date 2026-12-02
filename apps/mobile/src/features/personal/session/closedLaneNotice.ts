export type LaneUndo = "unarchive" | "unsettle" | null;

export interface ClosedLaneNotice<Lane> {
  readonly id: number;
  readonly lane: Lane;
  readonly undo: LaneUndo;
  readonly phase: "closed" | "reopening" | "failed";
}

export function createClosedLaneNotices<Lane>(
  publish: (notice: ClosedLaneNotice<Lane> | null) => void,
) {
  type Notice = ClosedLaneNotice<Lane>;
  let current: Notice | null = null;
  let nextId = 0;
  function update(notice: Notice | null) {
    current = notice;
    publish(notice);
  }
  return {
    show(lane: Lane, undo: LaneUndo) {
      update({ id: ++nextId, lane, undo, phase: "closed" });
    },
    dismiss(notice: Notice) {
      if (current === notice && notice.phase !== "reopening") update(null);
    },
    async reopen(
      notice: Notice,
      request: (lane: Lane, undo: NonNullable<LaneUndo>) => Promise<boolean>,
    ) {
      if (current !== notice || notice.undo === null || notice.phase === "reopening") return;
      const pending: Notice = { ...notice, phase: "reopening" };
      update(pending);
      const reopened = await request(notice.lane, notice.undo).catch(() => false);
      if (current === pending) update(reopened ? null : { ...notice, phase: "failed" });
    },
  };
}
