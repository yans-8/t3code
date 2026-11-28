import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  groupStarredSettingsByPage,
  isKnownSettingsPagePath,
  isKnownSettingsRowId,
  knownSettingsIds,
  partitionSettingsNavGroups,
  partitionSettingsRows,
  toggleSettingsId,
} from "./settingsDeclutter.logic";
import { settingsNavGroups, type SettingsSearchItem } from "./settingsSearch";

const item = (id: string, to: SettingsSearchItem["to"]): SettingsSearchItem => ({
  id,
  title: id,
  to,
});

describe("settings declutter", () => {
  it("defaults to nothing starred or hidden", () => {
    expect(DEFAULT_CLIENT_SETTINGS.settingsStarred).toEqual([]);
    expect(DEFAULT_CLIENT_SETTINGS.settingsHiddenRows).toEqual([]);
    expect(DEFAULT_CLIENT_SETTINGS.settingsHiddenPages).toEqual([]);
  });

  it("knows rows by their settings search id and pages by their path", () => {
    expect(isKnownSettingsRowId("time-format")).toBe(true);
    expect(isKnownSettingsRowId("from-another-build")).toBe(false);
    expect(isKnownSettingsRowId(undefined)).toBe(false);
    expect(isKnownSettingsPagePath("/settings/worktrees")).toBe(true);
    expect(isKnownSettingsPagePath("/settings/from-another-build")).toBe(false);
  });

  it("ignores unknown ids without dropping them from the saved list", () => {
    const saved = ["from-another-build", "time-format", "time-format"];
    expect(knownSettingsIds(saved)).toEqual(["time-format"]);
    expect(toggleSettingsId(saved, "chat-width")).toEqual([...saved, "chat-width"]);
    expect(toggleSettingsId(saved, "time-format")).toEqual(["from-another-build"]);
  });

  it("partitions a page's rows into visible and hidden in page order", () => {
    const rows = [
      item("a", "/settings/general"),
      item("b", "/settings/general"),
      item("c", "/settings/general"),
    ];
    const { visible, hidden } = partitionSettingsRows(rows, (row) => row.id, ["c", "a", "x"]);
    expect(visible.map((row) => row.id)).toEqual(["b"]);
    expect(hidden.map((row) => row.id)).toEqual(["a", "c"]);
  });

  it("moves hidden pages out of the nav and drops groups left empty", () => {
    const groups = settingsNavGroups(false);
    const code = groups.find((group) => group.paths.includes("/settings/worktrees"))!;
    const { groups: visible, hidden } = partitionSettingsNavGroups(groups, [
      ...code.paths,
      "/settings/labs",
      "/settings/from-another-build",
    ]);
    expect(visible.some((group) => group.heading === code.heading)).toBe(false);
    expect(visible.flatMap((group) => group.paths)).not.toContain("/settings/labs");
    expect(hidden).toEqual([...code.paths, "/settings/labs"]);
    expect(partitionSettingsNavGroups(groups, []).groups).toEqual(groups);
  });

  it("groups starred settings by page in nav order", () => {
    const items = [
      item("labs-row", "/settings/labs"),
      item("general-b", "/settings/general"),
      item("chat-row", "/settings/chat"),
      item("general-a", "/settings/general"),
      item("unstarred", "/settings/general"),
    ];
    const groups = groupStarredSettingsByPage(
      ["general-a", "labs-row", "general-b", "chat-row", "from-another-build"],
      items,
    );
    expect(groups.map((group) => [group.to, group.items.map((entry) => entry.id)])).toEqual([
      ["/settings/general", ["general-b", "general-a"]],
      ["/settings/chat", ["chat-row"]],
      ["/settings/labs", ["labs-row"]],
    ]);
  });
});
