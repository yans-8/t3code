import { describe, expect, it } from "vite-plus/test";

import {
  buildMoveToFolderMenuItem,
  buildThreadActionMenuItems,
  parseMoveToFolderChoice,
  type ThreadActionMenuState,
} from "./threadActionMenu.logic";

const baseState: ThreadActionMenuState = {
  canOperate: true,
  branch: null,
  projectFilter: null,
  isPinned: false,
  isSettled: false,
  autoSettleEnabled: true,
  isSnoozed: false,
  canSnoozeNow: true,
  isRegeneratingTitle: false,
  isRunning: false,
  hasCompletedRun: true,
  supports: {
    settlement: true,
    autoSettleOptOut: true,
    snooze: true,
    pinning: true,
    titleRegeneration: true,
  },
  snoozePresets: [
    { id: "hour", label: "In 1 hour", whenLabel: "3:00 PM", snoozedUntil: "2026-08-07T15:00:00Z" },
  ],
};

describe("buildThreadActionMenuItems", () => {
  it.each([false, true])(
    "disables both lifecycle directions without permission (reversed: %s)",
    (reversed) => {
      const items = buildThreadActionMenuItems({
        ...baseState,
        canOperate: false,
        isPinned: reversed,
        isSettled: reversed,
        isSnoozed: reversed,
      });
      const expected = reversed
        ? [
            "unpin",
            "unsettle",
            "unsnooze",
            "rename",
            "regenerate-title",
            "auto-settle",
            "archive",
            "delete",
          ]
        : [
            "pin",
            "settle",
            "snooze",
            "rename",
            "regenerate-title",
            "auto-settle",
            "archive",
            "delete",
          ];
      expect(items.filter((item) => item.disabled).map((item) => item.id)).toEqual(expected);
      expect(
        items.find((item) => item.id === "snooze")?.children?.every((child) => child.disabled) ??
          true,
      ).toBe(true);
    },
  );

  it("disables archive and turning into a project while the thread is running", () => {
    const items = buildThreadActionMenuItems({
      ...baseState,
      isRunning: true,
      canTurnIntoProject: true,
    });
    expect(items.find((item) => item.id === "archive")?.disabled).toBe(true);
    expect(items.find((item) => item.id === "turn-into-project")?.disabled).toBe(true);
  });

  it.each([
    ["while the thread is running", { isRunning: true }],
    ["before any run has completed", { hasCompletedRun: false }],
  ])("omits mark unread %s", (_, overrides) => {
    const items = buildThreadActionMenuItems({ ...baseState, ...overrides });
    expect(items.map((item) => item.id)).not.toContain("mark-unread");
  });

  it("offers continuing in a new thread only where the server supports it", () => {
    const ids = (state: Partial<ThreadActionMenuState>) =>
      buildThreadActionMenuItems({ ...baseState, ...state }).map((item) => item.id);
    expect(ids({})).not.toContain("continue-in-new-thread");
    expect(ids({ continueInNewThread: null })).not.toContain("continue-in-new-thread");
    expect(ids({ continueInNewThread: { disabled: false } })).toContain("continue-in-new-thread");
    const item = (state: Partial<ThreadActionMenuState>) =>
      buildThreadActionMenuItems({ ...baseState, ...state }).find(
        (entry) => entry.id === "continue-in-new-thread",
      );
    expect(item({ continueInNewThread: { disabled: true } })?.disabled).toBe(true);
    expect(item({ canOperate: false, continueInNewThread: { disabled: false } })?.disabled).toBe(
      true,
    );
  });

  it("disables only rename where no inline title editor exists", () => {
    const items = buildThreadActionMenuItems({ ...baseState, canRename: false });
    expect(items.filter((item) => item.disabled).map((item) => item.id)).toEqual(["rename"]);
  });
});

describe("Move to folder", () => {
  const folders = [
    { id: "f-clients", name: "Clients" },
    { id: "f-hiring", name: "Hiring" },
  ];

  it("lists folders with the current one checked, then new and remove", () => {
    const item = buildThreadActionMenuItems({
      ...baseState,
      folderMenu: { folders, currentFolderId: "f-hiring", anyInFolder: true },
    }).find((candidate) => candidate.id === "move-to-folder");
    expect(item?.children?.map((child) => [child.id, child.label, child.checked ?? false])).toEqual(
      [
        ["move-to-folder:f-clients", "Clients", false],
        ["move-to-folder:f-hiring", "Hiring", true],
        ["move-to-folder:new", "New folder…", false],
        ["move-to-folder:none", "Remove from folder", false],
      ],
    );
  });

  it("offers no removal for threads in no folder, and no menu outside folders", () => {
    const item = buildMoveToFolderMenuItem(
      { folders: [], currentFolderId: null, anyInFolder: false },
      "Move to folder",
    );
    expect(item.children?.map((child) => child.id)).toEqual(["move-to-folder:new"]);
    expect(
      buildThreadActionMenuItems(baseState).some((candidate) => candidate.id === "move-to-folder"),
    ).toBe(false);
  });

  it("parses each choice back, and nothing else", () => {
    expect(parseMoveToFolderChoice("move-to-folder:f-hiring")).toEqual({
      kind: "folder",
      folderId: "f-hiring",
    });
    expect(parseMoveToFolderChoice("move-to-folder:new")).toEqual({ kind: "new" });
    expect(parseMoveToFolderChoice("move-to-folder:none")).toEqual({ kind: "none" });
    expect(parseMoveToFolderChoice("move-to-folder")).toBeNull();
    expect(parseMoveToFolderChoice("move-to-folder:")).toBeNull();
    expect(parseMoveToFolderChoice("snooze:hour")).toBeNull();
  });
});
