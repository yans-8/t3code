// @effect-diagnostics globalTimers:off -- Owns the menu-bar Dot panel and its bounded call-start wait.
import {
  app,
  BrowserWindow,
  globalShortcut,
  nativeImage,
  screen,
  shell,
  Tray,
  type Session,
} from "electron";

// ChatGPT redirects this to the signed-in account's own Dot.
export const DOT_URL = "https://chatgpt.com/dots";
// Control+Option+Period shows or hides Dot from any app; adding Shift also starts a call. Not
// Control+Option+D: Magnet snaps the front window to the left third on it (Yan, 2026-12-10).
export const DOT_TOGGLE_ACCELERATOR = "Control+Alt+.";
export const DOT_CALL_ACCELERATOR = "Control+Alt+Shift+.";

const PANEL_WIDTH = 440;
const PANEL_HEIGHT = 720;
// Reported by the page script below whenever the number of live microphone tracks changes.
const MIC_MESSAGE = "__t3_dot_mic:";

// Sign-in and ChatGPT pages stay in the panel; every other link opens in the default browser.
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

// Counts live microphone tracks so the menu-bar dot can turn red during a call.
const MIC_TRACKING_SCRIPT = `(() => {
  if (window.__t3DotMic) return;
  window.__t3DotMic = true;
  const live = new Set();
  const report = () => console.debug(${JSON.stringify(MIC_MESSAGE)} + live.size);
  const media = navigator.mediaDevices;
  if (!media || !media.getUserMedia) return;
  const original = media.getUserMedia.bind(media);
  media.getUserMedia = async (constraints) => {
    const stream = await original(constraints);
    for (const track of stream.getAudioTracks()) {
      live.add(track);
      const done = () => { if (live.delete(track)) report(); };
      track.addEventListener("ended", done);
      const stop = track.stop.bind(track);
      track.stop = () => { stop(); done(); };
    }
    report();
    return stream;
  };
})();`;

// Waits up to 15s for the page's "Start call" button, then presses it once.
const START_CALL_SCRIPT = `new Promise((resolve) => {
  const deadline = Date.now() + 15000;
  const attempt = () => {
    const button = document.querySelector('button[aria-label="Start call"]');
    if (button && !button.disabled) { button.click(); resolve(true); return; }
    if (Date.now() > deadline) { resolve(false); return; }
    setTimeout(attempt, 250);
  };
  attempt();
})`;

/** A filled circle drawn at 2x for the menu bar: black template when idle, red while the mic is live. */
function dotIcon(live: boolean): Electron.NativeImage {
  const size = 36;
  const radius = live ? 12 : 11;
  const pixels = Buffer.alloc(size * size * 4);
  const center = (size - 1) / 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const distance = Math.hypot(x - center, y - center);
      const alpha = Math.max(0, Math.min(1, radius + 0.5 - distance));
      const offset = (y * size + x) * 4;
      // BGRA, premultiplied.
      if (live) {
        pixels[offset] = Math.round(0x3b * alpha);
        pixels[offset + 1] = Math.round(0x30 * alpha);
        pixels[offset + 2] = Math.round(0xff * alpha);
      }
      pixels[offset + 3] = Math.round(255 * alpha);
    }
  }
  const image = nativeImage.createFromBitmap(pixels, { width: size, height: size, scaleFactor: 2 });
  image.setTemplateImage(!live);
  return image;
}

let panel: BrowserWindow | null = null;
let tray: Tray | null = null;
let micLive = false;
let resolveSession: (() => Promise<Session>) | null = null;
let opening: Promise<BrowserWindow | null> | null = null;
// Set on quit so the panel's hide-on-close does not block the app from exiting.
let quitting = false;

function setMicLive(live: boolean) {
  if (micLive === live) return;
  micLive = live;
  if (tray === null || tray.isDestroyed()) return;
  tray.setImage(dotIcon(live));
  tray.setToolTip(live ? "Dot: on a call" : "Dot");
}

function placePanel(window: BrowserWindow) {
  const anchor = tray !== null && !tray.isDestroyed() ? tray.getBounds() : undefined;
  const point = anchor
    ? { x: anchor.x + anchor.width / 2, y: anchor.y + anchor.height }
    : screen.getCursorScreenPoint();
  const area = screen.getDisplayNearestPoint(point).workArea;
  const [width, height] = window.getSize() as [number, number];
  const x = Math.round(
    Math.min(Math.max(point.x - width / 2, area.x + 8), area.x + area.width - width - 8),
  );
  const y = anchor ? Math.max(area.y, Math.round(point.y + 4)) : area.y + 8;
  window.setPosition(x, Math.min(y, area.y + area.height - Math.min(height, area.height)));
}

async function createPanel(): Promise<BrowserWindow | null> {
  if (resolveSession === null) return null;
  const session = await resolveSession();
  const window = new BrowserWindow({
    width: PANEL_WIDTH,
    height: PANEL_HEIGHT,
    minWidth: 360,
    minHeight: 480,
    title: "Dot",
    show: false,
    frame: false,
    resizable: true,
    movable: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    roundedCorners: true,
    // macOS panel: floats over full-screen apps without taking the Dock or app switcher. Installed on macOS only.
    type: "panel",
    backgroundColor: "#ffffff",
    webPreferences: {
      session,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // A call keeps running while the panel is hidden.
      backgroundThrottling: false,
    },
  });
  window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  // Clicking away hides the panel; closing only hides it, so a call keeps going.
  window.on("blur", () => {
    if (window.isDestroyed() || window.webContents.isDevToolsFocused()) return;
    if (BrowserWindow.getFocusedWindow()?.getParentWindow() === window) return;
    window.hide();
  });
  window.on("close", (event) => {
    if (quitting) return;
    event.preventDefault();
    window.hide();
  });
  window.on("closed", () => {
    if (panel === window) panel = null;
    setMicLive(false);
  });
  const openExternal = (url: string) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url).catch(() => undefined);
  };
  const contents = window.webContents;
  contents.setWindowOpenHandler(({ url }) => {
    if (!staysInDotWindow(url)) {
      openExternal(url);
      return { action: "deny" };
    }
    // Sign-in popups float above the panel so its blur handler leaves it open.
    return {
      action: "allow",
      overrideBrowserWindowOptions: { parent: window, alwaysOnTop: true, width: 520, height: 680 },
    };
  });
  contents.on("will-navigate", (event, url) => {
    if (staysInDotWindow(url)) return;
    event.preventDefault();
    openExternal(url);
  });
  contents.on("dom-ready", () => {
    setMicLive(false);
    void contents.executeJavaScript(MIC_TRACKING_SCRIPT).catch(() => undefined);
  });
  contents.on("console-message", (event) => {
    const message = event.message;
    if (!message.startsWith(MIC_MESSAGE)) return;
    setMicLive(Number(message.slice(MIC_MESSAGE.length)) > 0);
  });
  contents.on("before-input-event", (event, input) => {
    if (input.type === "keyDown" && input.key === "Escape" && !input.isAutoRepeat) {
      event.preventDefault();
      window.hide();
    }
  });
  await window.loadURL(DOT_URL).catch(() => undefined);
  return window;
}

async function ensurePanel(): Promise<BrowserWindow | null> {
  if (panel !== null && !panel.isDestroyed()) return panel;
  if (opening === null) {
    opening = createPanel().finally(() => {
      opening = null;
    });
  }
  panel = await opening;
  return panel;
}

/** Shows the Dot panel under the menu-bar dot, optionally pressing ChatGPT's "Start call". */
export async function showDot(options: { startCall?: boolean } = {}): Promise<void> {
  const window = await ensurePanel();
  if (window === null || window.isDestroyed()) return;
  placePanel(window);
  window.show();
  window.focus();
  if (options.startCall && !micLive) {
    await window.webContents.executeJavaScript(START_CALL_SCRIPT).catch(() => undefined);
  }
}

export async function toggleDot(): Promise<void> {
  if (panel !== null && !panel.isDestroyed() && panel.isVisible() && panel.isFocused()) {
    panel.hide();
    return;
  }
  await showDot();
}

/** Installs the menu-bar dot and the two global shortcuts. The panel and its session are made on
 * first use, on the same browser profile as the built-in browser (ChatGPT sign-in, Chrome user
 * agent and microphone consent carry over). */
export function installDot(getSession: () => Promise<Session>): () => void {
  resolveSession = getSession;
  app.on("before-quit", () => {
    quitting = true;
  });
  tray = new Tray(dotIcon(false));
  tray.setToolTip("Dot");
  tray.on("click", () => void toggleDot());
  tray.on("right-click", () => void showDot({ startCall: true }));
  const registered = [
    globalShortcut.register(DOT_TOGGLE_ACCELERATOR, () => void toggleDot())
      ? DOT_TOGGLE_ACCELERATOR
      : null,
    globalShortcut.register(DOT_CALL_ACCELERATOR, () => void showDot({ startCall: true }))
      ? DOT_CALL_ACCELERATOR
      : null,
  ];
  return () => {
    quitting = true;
    for (const accelerator of registered) {
      if (accelerator !== null) globalShortcut.unregister(accelerator);
    }
    tray?.destroy();
    tray = null;
    panel?.destroy();
    panel = null;
  };
}
