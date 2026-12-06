import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { describe, expect, it } from "vite-plus/test";

import {
  HOST_SETTINGS_RESYNC_INTERVAL_MS,
  mergePhoneThreadMenuOrder,
  nextUntriedHostCandidate,
  PERSONAL_HOST_CLIENT_SETTING_KEYS,
  pickPersonalHostClientSettings,
  resolvePersonalClientSettings,
  shouldResyncHostSettings,
} from "./host-client-settings.logic";

describe("pickPersonalHostClientSettings", () => {
  it("keeps the personal keys and leaves device-local ones behind", () => {
    // A host setting the phone does not follow, such as one an older desktop still saves.
    const olderHostSetting = { touchMode: "on" };
    const picked = pickPersonalHostClientSettings({
      ...DEFAULT_CLIENT_SETTINGS,
      nextNeedsYouAutoAdvance: false,
      stuckThreadMinutes: 3,
      voiceReadingSpeed: 1.5,
      voiceMicrophones: [{ uid: "mic", name: "Mac mic" }] as never,
      ...olderHostSetting,
    });
    expect(Object.keys(picked).sort()).toEqual([...PERSONAL_HOST_CLIENT_SETTING_KEYS].sort());
    expect(picked).toMatchObject({
      nextNeedsYouAutoAdvance: false,
      stuckThreadMinutes: 3,
      voiceReadingSpeed: 1.5,
    });
    expect(picked).not.toHaveProperty("voiceMicrophones");
    expect(picked).not.toHaveProperty("touchMode");
  });
});

describe("resolvePersonalClientSettings", () => {
  it("uses the defaults before anything was copied", () => {
    const resolved = resolvePersonalClientSettings(undefined);
    expect(resolved.nextNeedsYouAutoAdvance).toBe(DEFAULT_CLIENT_SETTINGS.nextNeedsYouAutoAdvance);
    expect(resolved.stuckThreadMinutes).toBe(DEFAULT_CLIENT_SETTINGS.stuckThreadMinutes);
  });

  it("reads the copied values and falls back per key on one it cannot decode", () => {
    const resolved = resolvePersonalClientSettings({
      nextNeedsYouAutoAdvance: false,
      stuckThreadMinutes: "soon",
      threadMenuLayout: { order: ["archive"], hidden: [] },
    });
    expect(resolved.nextNeedsYouAutoAdvance).toBe(false);
    expect(resolved.stuckThreadMinutes).toBe(DEFAULT_CLIENT_SETTINGS.stuckThreadMinutes);
    expect(resolved.threadMenuLayout).toEqual({ order: ["archive"], hidden: [] });
  });

  it("applies phone-local overrides over synced host values", () => {
    const resolved = resolvePersonalClientSettings(
      {
        voiceReadingSpeed: 1.25,
        quickRepliesEnabled: false,
        autoContinueEnabled: false,
        nextNeedsYouAutoAdvance: true,
        readAloudButton: false,
      },
      {
        voiceReadingSpeed: 1.75,
        quickRepliesEnabled: true,
        autoContinueEnabled: true,
        nextNeedsYouAutoAdvance: false,
        readAloudButton: true,
      },
    );
    expect(resolved.voiceReadingSpeed).toBe(1.75);
    expect(resolved.quickRepliesEnabled).toBe(true);
    expect(resolved.autoContinueEnabled).toBe(true);
    expect(resolved.nextNeedsYouAutoAdvance).toBe(false);
    expect(resolved.readAloudButton).toBe(true);
  });
});

describe("multi-Mac sync helpers", () => {
  it("skips hosts already tried with no settings and picks the next connected host", () => {
    const tried = new Set(["m5"]);
    expect(nextUntriedHostCandidate(["m5", "m4", "m2"], tried)).toBe("m4");
    tried.add("m4");
    expect(nextUntriedHostCandidate(["m5", "m4"], tried)).toBeNull();
  });

  it("re-checks on foreground resume only after more than one hour", () => {
    expect(shouldResyncHostSettings(null, 10_000)).toBe(false);
    expect(shouldResyncHostSettings(1_000, 1_000 + HOST_SETTINGS_RESYNC_INTERVAL_MS)).toBe(false);
    expect(shouldResyncHostSettings(1_000, 1_000 + HOST_SETTINGS_RESYNC_INTERVAL_MS + 1)).toBe(
      true,
    );
  });
});

describe("mergePhoneThreadMenuOrder", () => {
  it("preserves desktop-only slots in their exact positions while reordering phone slots", () => {
    const phoneSlots = new Set(["open-session-mode", "archive", "move-to-folder", "snooze"]);
    const current = [
      "find",
      "archive",
      "move-to-folder",
      "filter-by-project",
      "snooze",
      "project-settings",
      "open-session-mode",
    ] as const;
    const merged = mergePhoneThreadMenuOrder(
      current,
      ["open-session-mode", "snooze", "archive", "move-to-folder"],
      phoneSlots,
    );
    expect(merged).toEqual([
      "find",
      "open-session-mode",
      "snooze",
      "filter-by-project",
      "archive",
      "project-settings",
      "move-to-folder",
    ]);
  });
});
