import { describe, expect, it } from "vite-plus/test";
import * as Schema from "effect/Schema";

import {
  parseQuickCaptureAccelerator,
  quickCaptureAccelerator,
  quickCaptureWindowBounds,
} from "./quickCapture.ts";
import { ClientSettingsSchema } from "./settings.ts";

const decodeClientSettings = Schema.decodeSync(ClientSettingsSchema);

const chord = {
  metaKey: false,
  ctrlKey: false,
  shiftKey: false,
  altKey: false,
  modKey: false,
};

describe("parseQuickCaptureAccelerator", () => {
  it("reads modifiers and named keys", () => {
    expect(parseQuickCaptureAccelerator("CommandOrControl+Shift+Space")).toEqual({
      ...chord,
      key: " ",
      modKey: true,
      shiftKey: true,
    });
    expect(parseQuickCaptureAccelerator("Alt+Plus")).toEqual({ ...chord, key: "+", altKey: true });
    expect(parseQuickCaptureAccelerator("ctrl+option+F12")).toEqual({
      ...chord,
      key: "f12",
      ctrlKey: true,
      altKey: true,
    });
  });

  it("rejects what Electron cannot register or a bare key", () => {
    for (const accelerator of [
      "",
      "K",
      "Shift",
      "Shift+Shift+K",
      "Hyper+K",
      "Control+Banana",
      "Control+",
      "Control+F25",
    ]) {
      expect(parseQuickCaptureAccelerator(accelerator), accelerator).toBeNull();
    }
  });

  it("round-trips recorded chords", () => {
    for (const accelerator of [
      "CommandOrControl+Shift+Space",
      "Super+Alt+K",
      "Control+Shift+Return",
      "Alt+Up",
      "CommandOrControl+Plus",
      "Shift+F5",
    ]) {
      const parsed = parseQuickCaptureAccelerator(accelerator);
      expect(parsed).not.toBeNull();
      expect(quickCaptureAccelerator(parsed!)).toBe(accelerator);
    }
  });
});

describe("quickCaptureWindowBounds", () => {
  it("centers the window in the top third of the work area", () => {
    expect(
      quickCaptureWindowBounds(
        { x: 1440, y: 25, width: 1920, height: 1055 },
        { width: 560, height: 140 },
      ),
    ).toEqual({ x: 2120, y: 307, width: 560, height: 140 });
  });

  it("stays inside a small work area", () => {
    expect(
      quickCaptureWindowBounds(
        { x: 0, y: 0, width: 400, height: 120 },
        { width: 560, height: 140 },
      ),
    ).toEqual({ x: 0, y: 0, width: 400, height: 120 });
  });
});

describe("quick capture settings", () => {
  it("defaults to off with no destination", () => {
    const settings = decodeClientSettings({});
    expect(settings.quickCaptureShortcut).toBe("");
    expect(settings.quickCaptureVoiceShortcut).toBe("Control+Alt+Shift+Space");
    expect(settings.quickCaptureTarget).toBeNull();
  });
});
