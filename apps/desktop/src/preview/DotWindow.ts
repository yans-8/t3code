// @effect-diagnostics nodeBuiltinImport:off -- Owns one plain Electron window for ChatGPT's Dot.
import { BrowserWindow, shell, type Session } from "electron";

// ChatGPT redirects this to the signed-in account's own Dot.
export const DOT_URL = "https://chatgpt.com/dots";

// Sign-in and ChatGPT pages stay in the window; every other link opens in the default browser.
const IN_WINDOW_HOSTS = [
  "chatgpt.com",
  "auth.openai.com",
  "openai.com",
  "accounts.google.com",
  "appleid.apple.com",
  "login.microsoftonline.com",
  "login.live.com",
  "challenges.cloudflare.com",
];

export function staysInDotWindow(url: string): boolean {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === "about:") return true;
    if (parsed.protocol !== "https:") return false;
    return IN_WINDOW_HOSTS.some(
      (host) => parsed.hostname === host || parsed.hostname.endsWith(`.${host}`),
    );
  } catch {
    return false;
  }
}

let dotWindow: BrowserWindow | null = null;

/** Shows the single Dot window, creating it on the given browser session (the same signed-in
 * profile as the built-in browser, so its Chrome user agent and microphone consent apply). */
export function showDotWindow(session: Session, parentBounds?: Electron.Rectangle): void {
  if (dotWindow !== null && !dotWindow.isDestroyed()) {
    if (dotWindow.isMinimized()) dotWindow.restore();
    dotWindow.show();
    dotWindow.focus();
    return;
  }
  const width = 480;
  const height = 820;
  const placement =
    parentBounds === undefined
      ? {}
      : {
          x: Math.max(0, parentBounds.x + parentBounds.width - width - 24),
          y: parentBounds.y + 48,
        };
  const window = new BrowserWindow({
    width,
    height: parentBounds === undefined ? height : Math.min(height, parentBounds.height - 72),
    minWidth: 360,
    minHeight: 480,
    ...placement,
    title: "Dot",
    show: false,
    backgroundColor: "#ffffff",
    webPreferences: {
      session,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  dotWindow = window;
  window.once("ready-to-show", () => window.show());
  window.on("closed", () => {
    if (dotWindow === window) dotWindow = null;
  });
  const openExternal = (url: string) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url).catch(() => undefined);
  };
  const contents = window.webContents;
  contents.setWindowOpenHandler(({ url }) => {
    if (staysInDotWindow(url)) return { action: "allow" };
    openExternal(url);
    return { action: "deny" };
  });
  contents.on("will-navigate", (event, url) => {
    if (staysInDotWindow(url)) return;
    event.preventDefault();
    openExternal(url);
  });
  void window.loadURL(DOT_URL);
}
