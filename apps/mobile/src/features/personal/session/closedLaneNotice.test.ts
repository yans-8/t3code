import { expect, it, vi } from "vite-plus/test";
import { createClosedLaneNotices, type ClosedLaneNotice } from "./closedLaneNotice";

function setup() {
  const changes: Array<ClosedLaneNotice<string> | null> = [];
  const notices = createClosedLaneNotices<string>((notice) => changes.push(notice));
  function visible() {
    const notice = changes.at(-1);
    if (!notice) throw new Error("Expected a visible lane notice");
    return notice;
  }
  return { notices, visible, changes };
}

it.each(["unarchive", "unsettle"] as const)(
  "keeps %s available for retry after a failed Undo",
  async (undo) => {
    const { notices, visible, changes } = setup();
    const first = Promise.withResolvers<boolean>();
    const request = vi.fn().mockReturnValueOnce(first.promise).mockResolvedValueOnce(true);
    notices.show("A", undo);
    const closed = visible();
    const pending = notices.reopen(closed, request);
    await notices.reopen(closed, request);
    notices.dismiss(closed); // The original expiry fires after the press.
    notices.dismiss(visible());
    expect(visible().phase).toBe("reopening");
    expect(request.mock.calls).toEqual([["A", undo]]);
    first.resolve(false);
    await pending;
    expect(visible().phase).toBe("failed");
    await notices.reopen(visible(), request);
    expect(request.mock.calls).toEqual([
      ["A", undo],
      ["A", undo],
    ]);
    expect(changes.at(-1)).toBeNull();
  },
);

it.each([true, false])(
  "ignores an older lane's acknowledgment (%s) and dismissal",
  async (success) => {
    const { notices, visible, changes } = setup();
    const first = Promise.withResolvers<boolean>();
    notices.show("A", "unarchive");
    const older = visible();
    const pending = notices.reopen(older, () => first.promise);
    notices.show("B", null);
    const newer = visible();
    notices.dismiss(older);
    first.resolve(success);
    await pending;
    expect(visible()).toBe(newer);
    notices.dismiss(newer);
    expect(changes.at(-1)).toBeNull();
  },
);

it("can retry after the host disconnects during Undo", async () => {
  const { notices, visible, changes } = setup();
  notices.show("A", "unarchive");
  await notices.reopen(visible(), async () => {
    throw new Error("Disconnected");
  });
  expect(visible().phase).toBe("failed");
  await notices.reopen(visible(), async () => true);
  expect(changes.at(-1)).toBeNull();
});
