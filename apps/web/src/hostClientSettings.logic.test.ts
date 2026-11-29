import { DEFAULT_CLIENT_SETTINGS, type ClientSettings } from "@t3tools/contracts/settings";
import { describe, expect, it } from "vite-plus/test";

import {
  DEVICE_LOCAL_CLIENT_SETTING_KEYS,
  mergeHostClientSettings,
} from "./hostClientSettings.logic";

describe("mergeHostClientSettings", () => {
  const phone: ClientSettings = {
    ...DEFAULT_CLIENT_SETTINGS,
    touchMode: "on",
    voiceMicrophone: "iphone-mic",
    voiceReplyVoice: "Ava",
    chatWidth: "comfortable",
  };
  const mac: ClientSettings = {
    ...DEFAULT_CLIENT_SETTINGS,
    touchMode: "off",
    voiceMicrophone: "studio-mic",
    voiceReplyVoice: "Samantha",
    quickCaptureShortcut: "Control+Alt+Space",
    chatWidth: "wide",
    notificationAttentionSound: "rise",
    stuckThreadMinutes: 15,
  };

  it("takes the desktop app's preferences and keeps this device's own", () => {
    const merged = mergeHostClientSettings(phone, mac);
    expect(merged.chatWidth).toBe("wide");
    expect(merged.notificationAttentionSound).toBe("rise");
    expect(merged.stuckThreadMinutes).toBe(15);
    expect(merged.touchMode).toBe("on");
    expect(merged.voiceMicrophone).toBe("iphone-mic");
    expect(merged.voiceReplyVoice).toBe("Ava");
    expect(merged.quickCaptureShortcut).toBe(phone.quickCaptureShortcut);
  });

  it("keeps every device-local key and copies every other one", () => {
    const merged = mergeHostClientSettings(phone, mac);
    for (const key of Object.keys(DEFAULT_CLIENT_SETTINGS) as Array<keyof ClientSettings>) {
      const expected = (DEVICE_LOCAL_CLIENT_SETTING_KEYS as ReadonlyArray<string>).includes(key)
        ? phone[key]
        : mac[key];
      expect(merged[key], key).toEqual(expected);
    }
  });
});
