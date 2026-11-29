import { threadFolderTag } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import type { ThreadListV2ListItem } from "../../threads/threadListV2";
import { withThreadListFolders } from "./threadListFolders";

const clients = { id: "clients", name: "Clients" };
const ops = { id: "ops", name: "Ops" };

function row(
  id: string,
  options: { tags?: string[]; pinned?: boolean; snoozed?: boolean } = {},
): ThreadListV2ListItem {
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
  } as unknown as ThreadListV2ListItem;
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

describe("withThreadListFolders", () => {
  it("lists folders after pinned threads and takes their inbox threads out of the list", () => {
    const items = [
      row("pinned", { pinned: true, tags: [threadFolderTag("clients")] }),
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
});
