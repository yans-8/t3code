import { describe, expect, it } from "vite-plus/test";

import type { ContextMenuItem } from "@t3tools/contracts";
import { parseMoveToFolderChoice } from "@t3tools/client-runtime/state/thread-folders";

import {
  applyThreadMenuLayout,
  buildMoveToFolderMenuItem,
  buildSidebarThreadMenuItems,
  buildThreadActionMenuItems,
  type ThreadActionMenuState,
} from "./threadActionMenu.logic";

const baseState: ThreadActionMenuState = {
  canOperate: true,
  branch: null,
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
      expect(
        items
          .filter((item) => item.disabled)
          .map((item) => item.id)
          .sort(),
      ).toEqual(expected.sort());
      expect(
        items.find((item) => item.id === "snooze")?.children?.every((child) => child.disabled) ??
          true,
      ).toBe(true);
    },
  );

  it("disables archive, moving and turning into a project while the thread is running", () => {
    const items = buildThreadActionMenuItems({
      ...baseState,
      isRunning: true,
      canTurnIntoProject: true,
      canContinueElsewhere: true,
    });
    expect(items.find((item) => item.id === "archive")?.disabled).toBe(true);
    expect(items.find((item) => item.id === "turn-into-project")?.disabled).toBe(true);
    expect(items.find((item) => item.id === "continue-elsewhere")?.disabled).toBe(true);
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

  it("keeps common commands in the same order when the sidebar has contextual actions", () => {
    const header = buildThreadActionMenuItems({ ...baseState, canFind: true });
    const sidebar = buildThreadActionMenuItems({
      ...baseState,
      folderMenu: { folders: [], currentFolderId: null, anyInFolder: false },
    });
    const headerIds = header.map((item) => item.id);
    expect(sidebar.flatMap(({ id }) => (headerIds.includes(id) ? [id] : []))).toEqual(
      headerIds.filter((id) => id !== "find"),
    );
    expect(sidebar[0]).toMatchObject({ id: "rename" });
    expect(sidebar[0]?.separatorBefore).toBeUndefined();
    expect(sidebar.filter((item) => item.separatorBefore).map((item) => item.id)).toEqual([
      "copy",
      "project-settings",
      "archive",
    ]);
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

describe("applyThreadMenuLayout", () => {
  const state: ThreadActionMenuState = { ...baseState, branch: "main", canFind: true };
  const items = buildThreadActionMenuItems(state);
  const ids = (list: ReadonlyArray<{ readonly id: string }>) => list.map((item) => item.id);
  const separators = (list: ReadonlyArray<{ readonly id: string; separatorBefore?: boolean }>) =>
    list.filter((item) => item.separatorBefore).map((item) => item.id);

  it("returns the default menu for an empty layout", () => {
    expect(applyThreadMenuLayout(items, { order: [], hidden: [] })).toBe(items);
  });

  it("matches the default menu when the order lists every slot in default order", () => {
    const laidOut = applyThreadMenuLayout(items, {
      order: ["find", "new-thread-on-branch", "rename"],
      hidden: [],
    });
    expect(laidOut).toEqual(items);
  });

  it("moves ordered slots first and keeps the rest in default order", () => {
    const laidOut = applyThreadMenuLayout(items, { order: ["archive", "pin"], hidden: [] });
    expect(ids(laidOut).slice(0, 2)).toEqual(["archive", "pin"]);
    expect(ids(laidOut).slice(2)).toEqual(
      ids(items).filter((id) => id !== "archive" && id !== "pin"),
    );
  });

  it("follows a toggled item through its slot", () => {
    const pinned = buildThreadActionMenuItems({ ...state, isPinned: true });
    expect(ids(applyThreadMenuLayout(pinned, { order: ["pin"], hidden: [] }))[0]).toBe("unpin");
  });

  it("removes hidden slots, including both directions of a toggle", () => {
    const laidOut = applyThreadMenuLayout(items, { order: [], hidden: ["pin", "snooze"] });
    expect(ids(laidOut)).not.toContain("pin");
    expect(ids(laidOut)).not.toContain("snooze");
    expect(ids(laidOut)).toContain("settle");
  });

  it("ignores unknown ids and slots the thread does not offer", () => {
    const laidOut = applyThreadMenuLayout(items, {
      order: ["nope", "share-guest", "pin"],
      hidden: ["nope", "unsettle"],
    });
    expect(ids(laidOut)[0]).toBe("pin");
    expect(ids(laidOut)).toHaveLength(ids(items).length);
  });

  it("never hides rename but lets archive and delete be hidden", () => {
    const laidOut = applyThreadMenuLayout(items, {
      order: [],
      hidden: ["rename", "archive", "delete", "copy"],
    });
    expect(ids(laidOut)).toContain("rename");
    expect(ids(laidOut)).not.toContain("archive");
    expect(ids(laidOut)).not.toContain("delete");
    expect(ids(laidOut)).not.toContain("copy");
  });

  it("separates runs from different default groups", () => {
    expect(separators(items)).toEqual(["rename", "copy", "project-settings", "archive"]);
    const laidOut = applyThreadMenuLayout(items, {
      order: [],
      hidden: ["copy", "project-settings"],
    });
    expect(separators(laidOut)).toEqual(["rename", "auto-settle", "archive"]);
  });

  it("recomputes separators when an item moves to another group", () => {
    const laidOut = applyThreadMenuLayout(items, { order: ["delete", "pin"], hidden: [] });
    expect(ids(laidOut).slice(0, 3)).toEqual(["delete", "pin", "find"]);
    expect(laidOut[0]?.separatorBefore).toBeUndefined();
    expect(laidOut[1]?.separatorBefore).toBe(true);
    expect(laidOut[2]?.separatorBefore).toBe(true);
  });

  it("drops a separator that would lead the menu", () => {
    const laidOut = applyThreadMenuLayout(items, { order: ["rename"], hidden: [] });
    expect(laidOut[0]?.id).toBe("rename");
    expect(laidOut[0]?.separatorBefore).toBeUndefined();
  });
});

describe("buildSidebarThreadMenuItems", () => {
  it("keeps guest sharing, copying and triage open to read-only clients", () => {
    const items = buildSidebarThreadMenuItems({
      ...baseState,
      canOperate: false,
      canTriage: true,
      grouped: false,
      branch: "main",
      canShareWithGuest: true,
      canContinueElsewhere: true,
      canMoveWorkspace: true,
      confirmsDelete: true,
    });
    const disabled = (list: ReadonlyArray<ContextMenuItem>): string[] =>
      list.flatMap((item) => [
        ...(item.disabled ? [item.id] : []),
        ...disabled(item.children ?? []),
      ]);
    expect(disabled(items)).toEqual([
      "pin",
      "rename",
      "regenerate-title",
      "organize",
      "group",
      "move-workspace",
      "continue-elsewhere",
      "archive",
      "delete",
    ]);
  });
});
