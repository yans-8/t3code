import { describe, expect, it } from "vite-plus/test";
import { personalThreadActions } from "./personalThreadActions";

const action = (id: string) => ({ id, title: id });

describe("personal iPhone thread action placement", () => {
  const retained = [
    "archive",
    "mark-unread",
    "snooze",
    "unsnooze",
    "move-to-folder",
    "pin",
    "unpin",
    "rename",
    "regenerate-title",
    "open-session-mode",
    "copy-thread",
    "move-workspace",
  ];
  const removed = [
    "continue-elsewhere",
    "share-guest",
    "starred-messages",
    "copy-thread-id",
    "arrange",
    "arrange-menu",
    "move-up",
    "move-down",
    "settle",
    "unsettle",
    "auto-settle",
    "turn-into-project",
    "customize-menu",
    "delete",
    "continue-in-new-thread",
    "find",
  ];
  const entries = [...retained, ...removed].map(action);
  it("keeps just the four secondary actions in More, even if an old menu wraps them", () => {
    const nested = [{ ...action("more"), subactions: entries }, action("copy-thread")];
    expect(personalThreadActions(nested, "more").map((item) => item.id)).toEqual([
      "regenerate-title",
      "open-session-mode",
      "copy-thread",
      "move-workspace",
    ]);
  });
  it("offers pin and rename on non-draggable long-press rows without repeating swipes", () => {
    expect(personalThreadActions(entries, "hold").map((item) => item.id)).toEqual([
      "pin",
      "unpin",
      "rename",
      "regenerate-title",
      "open-session-mode",
      "copy-thread",
      "move-workspace",
    ]);
  });
  it("retains allowed swipe actions for VoiceOver but removes all rejected actions", () => {
    const accessible = personalThreadActions(entries, "accessibility").map((item) => item.id);
    expect(new Set(accessible)).toEqual(new Set(retained));
    expect(accessible.some((id) => removed.includes(id!))).toBe(false);
  });
  it("keeps unavailable or disabled actions from being accidentally substituted", () => {
    expect(
      personalThreadActions(
        [
          { ...action("regenerate-title"), attributes: { disabled: true } },
          { ...action("move-workspace"), attributes: { hidden: true } },
          action("archive"),
        ],
        "more",
      ),
    ).toEqual([{ ...action("regenerate-title"), attributes: { disabled: true } }]);
  });
});
