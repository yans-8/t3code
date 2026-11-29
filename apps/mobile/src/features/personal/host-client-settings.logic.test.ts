import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { describe, expect, it } from "vite-plus/test";

import {
  PERSONAL_HOST_CLIENT_SETTING_KEYS,
  pickPersonalHostClientSettings,
  resolvePersonalClientSettings,
} from "./host-client-settings.logic";

describe("pickPersonalHostClientSettings", () => {
  it("keeps the personal keys and leaves device-local ones behind", () => {
    const picked = pickPersonalHostClientSettings({
      ...DEFAULT_CLIENT_SETTINGS,
      nextNeedsYouAutoAdvance: false,
      stuckThreadMinutes: 3,
      voiceReadingSpeed: 1.5,
      voiceMicrophones: [{ uid: "mic", name: "Mac mic" }] as never,
      touchMode: "on",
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
});
