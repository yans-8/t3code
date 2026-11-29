/** Why this device can or cannot take push notifications, before anything is asked. */
export type WebPushSupport =
  | "supported"
  /** The desktop app has its own notifications. */
  | "desktop-app"
  /** Push needs HTTPS (or localhost). */
  | "insecure"
  /** iPhone and iPad offer push only to a web app added to the Home Screen. */
  | "ios-not-installed"
  | "unsupported";

export function resolveWebPushSupport(input: {
  readonly electron: boolean;
  readonly secureContext: boolean;
  readonly ios: boolean;
  /** `navigator.standalone` on iOS, or a standalone display mode elsewhere. */
  readonly standalone: boolean;
  readonly serviceWorker: boolean;
  readonly pushManager: boolean;
  readonly notification: boolean;
}): WebPushSupport {
  if (input.electron) return "desktop-app";
  if (!input.secureContext) return "insecure";
  if (input.ios && !input.standalone) return "ios-not-installed";
  if (!input.serviceWorker || !input.pushManager || !input.notification) return "unsupported";
  return "supported";
}

/** iPadOS reports itself as a Mac; a Mac has no touch points. */
export function isIosDevice(userAgent: string, maxTouchPoints: number): boolean {
  return (
    /iPhone|iPad|iPod/u.test(userAgent) || (/Macintosh/u.test(userAgent) && maxTouchPoints > 1)
  );
}

/** A short name for the device, so the server's list tells a phone from a laptop. */
export function describeDevice(userAgent: string, maxTouchPoints: number): string {
  const device = /iPhone/u.test(userAgent)
    ? "iPhone"
    : /iPad/u.test(userAgent) || (/Macintosh/u.test(userAgent) && maxTouchPoints > 1)
      ? "iPad"
      : /Android/u.test(userAgent)
        ? "Android"
        : /Macintosh/u.test(userAgent)
          ? "Mac"
          : /Windows/u.test(userAgent)
            ? "Windows"
            : /Linux/u.test(userAgent)
              ? "Linux"
              : "Browser";
  const browser = /Edg\//u.test(userAgent)
    ? "Edge"
    : /Firefox\//u.test(userAgent)
      ? "Firefox"
      : /Chrome\//u.test(userAgent)
        ? "Chrome"
        : /Safari\//u.test(userAgent)
          ? "Safari"
          : null;
  return browser === null ? device : `${device} · ${browser}`;
}

/** `applicationServerKey` wants the raw key bytes, which the server sends as base64url. */
export function base64UrlToBytes(value: string): Uint8Array<ArrayBuffer> {
  const base64 = value.replaceAll("-", "+").replaceAll("_", "/");
  const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), "=");
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

/** Whether an existing subscription was made with this server key, so it can be kept. */
export function sameServerKey(
  existing: ArrayBuffer | null | undefined,
  publicKey: string,
): boolean {
  if (existing === null || existing === undefined) return false;
  const expected = base64UrlToBytes(publicKey);
  const actual = new Uint8Array(existing);
  return (
    actual.length === expected.length && actual.every((byte, index) => byte === expected[index])
  );
}
