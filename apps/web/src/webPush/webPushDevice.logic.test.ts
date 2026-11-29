import { describe, expect, it } from "vite-plus/test";

import {
  base64UrlToBytes,
  describeDevice,
  isIosDevice,
  resolveWebPushSupport,
  sameServerKey,
} from "./webPushDevice.logic";

const IPHONE_SAFARI =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
const IPAD_DESKTOP_MODE =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15";
const MAC_CHROMIUM =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";

const BROWSER = {
  electron: false,
  secureContext: true,
  ios: false,
  standalone: false,
  serviceWorker: true,
  pushManager: true,
  notification: true,
};

describe("resolveWebPushSupport", () => {
  it("offers push in a secure desktop browser", () => {
    expect(resolveWebPushSupport(BROWSER)).toBe("supported");
  });

  it("explains why push is unavailable, most actionable first", () => {
    expect(resolveWebPushSupport({ ...BROWSER, electron: true })).toBe("desktop-app");
    expect(resolveWebPushSupport({ ...BROWSER, secureContext: false })).toBe("insecure");
    // Safari in a tab has no PushManager; the fix is the Home Screen app, not another browser.
    expect(resolveWebPushSupport({ ...BROWSER, ios: true, pushManager: false })).toBe(
      "ios-not-installed",
    );
    expect(resolveWebPushSupport({ ...BROWSER, ios: true, standalone: true })).toBe("supported");
    expect(resolveWebPushSupport({ ...BROWSER, pushManager: false })).toBe("unsupported");
  });
});

describe("device names", () => {
  it("tells iPhone, iPad in desktop mode and a Mac apart", () => {
    expect(isIosDevice(IPHONE_SAFARI, 5)).toBe(true);
    expect(isIosDevice(IPAD_DESKTOP_MODE, 5)).toBe(true);
    expect(isIosDevice(MAC_CHROMIUM, 0)).toBe(false);
    expect(describeDevice(IPHONE_SAFARI, 5)).toBe("iPhone · Safari");
    expect(describeDevice(IPAD_DESKTOP_MODE, 5)).toBe("iPad · Safari");
    expect(describeDevice(MAC_CHROMIUM, 0)).toBe("Mac · Chrome");
  });
});

describe("server keys", () => {
  const key =
    "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8";

  it("decodes base64url without padding", () => {
    const bytes = base64UrlToBytes(key);
    expect(bytes.length).toBe(65);
    expect(bytes[0]).toBe(0x04);
  });

  it("keeps a subscription only when it was made with the same key", () => {
    expect(sameServerKey(base64UrlToBytes(key).buffer, key)).toBe(true);
    const other = base64UrlToBytes(key);
    other[64] = 0;
    expect(sameServerKey(other.buffer, key)).toBe(false);
    expect(sameServerKey(null, key)).toBe(false);
  });
});
