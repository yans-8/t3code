import { threadFolderTag } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { threadJumpTarget } from "../../keyboard/threadKeyboardShortcuts";
import type { ThreadListV2ListItem, ThreadListV2ThreadListItem } from "../../threads/threadListV2";
import { reorderThreadFolderList, withThreadListFolders } from "./threadListFolders";

const clients = { id: "clients", name: "Clients" };
const ops = { id: "ops", name: "Ops" };

function row(
  id: string,
  options: { tags?: string[]; pinned?: boolean; snoozed?: boolean } = {},
): ThreadListV2ThreadListItem {
  return {
    type: "v2-thread",
    key: `v2-thread:env:${id}`,
    item: {
      thread: { environmentId: "env", id, source: { tags: options.tags ?? [] } },
      variant: options.snoozed ? "slim" : "card",
      snoozed: options.snoozed === true,
      pinned: options.pinned === true,
      wokeAt: null,
      isLast: false,
    },
  } as unknown as ThreadListV2ThreadListItem;
}

const shelf = {
  type: "v2-snoozed-shelf",
  key: "v2-snoozed-shelf",
} as unknown as ThreadListV2ListItem;
const keys = (items: ReadonlyArray<{ readonly key: string }>) => items.map((item) => item.key);
const base = {
  folders: [clients, ops],
  collapsedFolderIds: new Set<string>(),
  canFile: () => true,
  onlyNonEmpty: false,
  selectedThreadKey: null,
};

describe("reorderThreadFolderList", () => {
  const projects = { id: "projects", name: "Projects" };
  const folders = [clients, ops, projects];

  it("moves folders above or below the target and keeps threads with each folder", () => {
    const moved = reorderThreadFolderList(folders, projects.id, clients.id, "before");
    expect(moved).toEqual([projects, clients, ops]);
    expect(reorderThreadFolderList(moved, projects.id, ops.id, "after")).toEqual(folders);
    const thread = row("venchi", { tags: [threadFolderTag("clients")] });
    expect(keys(withThreadListFolders([thread], { ...base, folders: moved }))).toEqual([
      "personal-folder:projects",
      "personal-folder:clients",
      "v2-thread:env:venchi",
      "personal-folder:ops",
    ]);
  });

  it("leaves unchanged or stale drops alone", () => {
    expect(reorderThreadFolderList(folders, clients.id, ops.id, "before")).toBe(folders);
    expect(reorderThreadFolderList(folders, clients.id, clients.id, "after")).toBe(folders);
    expect(reorderThreadFolderList(folders, projects.id, "missing", "before")).toBe(folders);
    expect(reorderThreadFolderList(folders, "missing", projects.id, "before")).toBe(folders);
  });
});

describe("withThreadListFolders", () => {
  it("lists folders after pinned threads and takes their inbox threads out of the list", () => {
    const items = [
      row("pinned", { pinned: true }),
      row("a", { tags: [threadFolderTag("clients")] }),
      row("b"),
      shelf,
      row("snoozed", { snoozed: true, tags: [threadFolderTag("clients")] }),
    ];
    const result = withThreadListFolders(items, {
      ...base,
      collapsedFolderIds: new Set(["clients"]),
    });
    expect(keys(result)).toEqual([
      "v2-thread:env:pinned",
      "personal-folder:clients",
      "personal-folder:ops",
      "v2-thread:env:b",
      "v2-snoozed-shelf",
      "v2-thread:env:snoozed",
    ]);
    expect(result[1]).toMatchObject({ count: 1, expanded: false });
    expect(threadJumpTarget(result, "thread.jump.2")).toMatchObject({
      item: { thread: { id: "b" } },
    });
    expect(threadJumpTarget(result, "thread.jump.3")).toMatchObject({
      item: { thread: { id: "snoozed" } },
    });
  });

  it("keeps a pinned shortcut and a folder row for the same thread", () => {
    const tags = [threadFolderTag("clients")];
    const pinned = row("venchi", { pinned: true, tags });
    const result = withThreadListFolders([pinned], base);
    expect(keys(result)).toEqual([
      "v2-thread:env:venchi",
      "personal-folder:clients",
      "folder:v2-thread:env:venchi",
      "personal-folder:ops",
    ]);
    expect(result[2]).toMatchObject({
      folderId: "clients",
      item: { thread: pinned.item.thread, pinned: true },
    });
    expect(keys(withThreadListFolders([row("venchi", { tags })], base))).toEqual([
      "personal-folder:clients",
      "v2-thread:env:venchi",
      "personal-folder:ops",
    ]);
  });

  it("shows folders expanded by default", () => {
    const items = [
      row("a", { tags: [threadFolderTag("clients")] }),
      row("b", { tags: [threadFolderTag("ops")] }),
    ];
    const result = withThreadListFolders(items, base);
    expect(keys(result)).toEqual([
      "personal-folder:clients",
      "v2-thread:env:a",
      "personal-folder:ops",
      "v2-thread:env:b",
    ]);
    expect(result[1]).toMatchObject({ folderId: "clients" });
    expect(result[3]).toMatchObject({ folderId: "ops" });
    expect(threadJumpTarget(result, "thread.jump.2")).toMatchObject({
      item: { thread: { id: "b" } },
    });
  });

  it("leaves threads that need the user and the open thread in place", () => {
    const items = [
      row("waiting", { tags: [threadFolderTag("clients")] }),
      row("open", { tags: [threadFolderTag("clients")] }),
    ];
    const result = withThreadListFolders(items, {
      ...base,
      canFile: (item) => item.item.thread.id !== "waiting",
      selectedThreadKey: "env:open",
      onlyNonEmpty: true,
    });
    expect(keys(result)).toEqual(["v2-thread:env:waiting", "v2-thread:env:open"]);
    expect(result.every((item) => !("folderId" in item))).toBe(true);
  });

  it("changes nothing without folders", () => {
    const items = [row("a", { tags: [threadFolderTag("gone")] })];
    expect(withThreadListFolders(items, { ...base, folders: [] })).toBe(items);
  });

  it("recomputes trailing dividers around folder headers and marks last folder rows", () => {
    const items = [
      { ...row("pinned", { pinned: true }), showTrailingDivider: true },
      { ...row("c1", { tags: [threadFolderTag("clients")] }), showTrailingDivider: true },
      { ...row("c2", { tags: [threadFolderTag("clients")] }), showTrailingDivider: true },
      { ...row("o1", { tags: [threadFolderTag("ops")] }), showTrailingDivider: true },
      { ...row("inbox1"), showTrailingDivider: true },
      { ...row("inbox2"), showTrailingDivider: false },
    ] as ThreadListV2ListItem[];
    const result = withThreadListFolders(items, base);
    expect(keys(result)).toEqual([
      "v2-thread:env:pinned",
      "personal-folder:clients",
      "v2-thread:env:c1",
      "v2-thread:env:c2",
      "personal-folder:ops",
      "v2-thread:env:o1",
      "v2-thread:env:inbox1",
      "v2-thread:env:inbox2",
    ]);
    // Pinned row before a folder header hides its divider.
    expect(result[0]).toMatchObject({ showTrailingDivider: false });
    // First row inside clients has a divider; last row inside clients hides it and is marked last.
    expect(result[2]).toMatchObject({ folderId: "clients", showTrailingDivider: true });
    expect(result[3]).toMatchObject({
      folderId: "clients",
      showTrailingDivider: false,
      isLastInFolder: true,
    });
    // Single row inside ops before unfiled inbox row hides its divider and is marked last.
    expect(result[5]).toMatchObject({
      folderId: "ops",
      showTrailingDivider: false,
      isLastInFolder: true,
    });
    // Inbox rows keep normal dividers.
    expect(result[6]).toMatchObject({ showTrailingDivider: true });
    expect(result[7]).toMatchObject({ showTrailingDivider: false });
  });
});
