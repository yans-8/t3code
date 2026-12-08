import { assert, it } from "@effect/vitest";
import {
  DEFAULT_CLIENT_SETTINGS,
  EnvironmentId,
  ThreadId,
  type ClientSettings,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Electron from "electron";
import { beforeEach, vi } from "vite-plus/test";

const { registered, registerMock, unregisterMock, focusedWindowMock, hideMock } = vi.hoisted(() => {
  const registered = new Map<string, () => void>();
  return {
    registered,
    registerMock: vi.fn((accelerator: string, callback: () => void) => {
      registered.set(accelerator, callback);
      return true;
    }),
    unregisterMock: vi.fn((accelerator: string) => void registered.delete(accelerator)),
    focusedWindowMock: vi.fn((): unknown => null),
    hideMock: vi.fn(),
  };
});

vi.mock("./captureSource.ts", () => ({
  readCaptureSource: async () => "https://example.test/invoice",
}));

vi.mock("electron", () => ({
  app: { hide: hideMock },
  BrowserWindow: { getFocusedWindow: focusedWindowMock },
  globalShortcut: { register: registerMock, unregister: unregisterMock },
  nativeTheme: { shouldUseDarkColors: false },
  screen: {
    getCursorScreenPoint: () => ({ x: 10, y: 10 }),
    getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 1440, height: 900 } }),
  },
}));

import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import * as ElectronWindow from "../electron/ElectronWindow.ts";
import * as DesktopClientSettings from "../settings/DesktopClientSettings.ts";
import * as DesktopQuickCapture from "./DesktopQuickCapture.ts";
import * as DesktopWindow from "../window/DesktopWindow.ts";

class FakeWindow {
  readonly listeners = new Map<string, () => void>();
  readonly webContents = {
    id: 9,
    mainFrame: {},
    setWindowOpenHandler: vi.fn(),
    on: vi.fn(),
  };
  readonly options: Electron.BrowserWindowConstructorOptions;
  loadedUrl: string | null = null;
  destroyed = false;
  focused = false;
  constructor(options: Electron.BrowserWindowConstructorOptions) {
    this.options = options;
  }
  isDestroyed = () => this.destroyed;
  isFocused = () => this.focused;
  setAlwaysOnTop = vi.fn();
  setVisibleOnAllWorkspaces = vi.fn();
  show = vi.fn();
  focus = vi.fn(() => {
    this.focused = true;
  });
  destroy = vi.fn();
  once(event: string, listener: () => void) {
    this.listeners.set(event, listener);
  }
  close = vi.fn(() => {
    this.destroyed = true;
    this.listeners.get("closed")?.();
  });
  loadURL(url: string) {
    this.loadedUrl = url;
    return Promise.resolve();
  }
}

const windows: FakeWindow[] = [];
const dispatched: unknown[] = [];

beforeEach(() => {
  registered.clear();
  windows.length = 0;
  dispatched.length = 0;
  registerMock.mockClear();
  unregisterMock.mockClear();
  hideMock.mockClear();
  focusedWindowMock.mockReset().mockReturnValue(null);
});

const layerTest = (platform: NodeJS.Platform, stored: Partial<ClientSettings> = {}) =>
  DesktopQuickCapture.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.succeed(
          DesktopEnvironment.DesktopEnvironment,
          DesktopEnvironment.DesktopEnvironment.of({
            platform,
            isDevelopment: false,
            displayName: "T3 Code",
            preloadPath: "/app/preload.js",
          } as DesktopEnvironment.DesktopEnvironment["Service"]),
        ),
        Layer.succeed(
          DesktopClientSettings.DesktopClientSettings,
          DesktopClientSettings.DesktopClientSettings.of({
            get: Effect.succeedSome({
              ...DEFAULT_CLIENT_SETTINGS,
              quickCaptureVoiceShortcut: "",
              ...stored,
            }),
            set: () => Effect.void,
          }),
        ),
        Layer.mock(DesktopWindow.DesktopWindow, {
          dispatchQuickCaptureThread: (thread) =>
            Effect.sync(() => {
              dispatched.push(thread);
            }),
        }),
        Layer.mock(ElectronWindow.ElectronWindow, {
          create: (options) =>
            Effect.sync(() => {
              const window = new FakeWindow(options);
              windows.push(window);
              return window as unknown as Electron.BrowserWindow;
            }),
        }),
      ),
    ),
  );

const settings = (quickCaptureShortcut: string): ClientSettings => ({
  ...DEFAULT_CLIENT_SETTINGS,
  quickCaptureShortcut,
  quickCaptureVoiceShortcut: "",
});

it.effect("registers the stored shortcut and follows changes", () =>
  Effect.gen(function* () {
    const capture = yield* DesktopQuickCapture.DesktopQuickCapture;
    yield* capture.initialize;
    assert.deepEqual([...registered.keys()], ["CommandOrControl+Shift+K"]);

    yield* capture.configure(settings("Alt+Space"));
    assert.deepEqual([...registered.keys()], ["Alt+Space"]);
    assert.deepEqual(yield* capture.state, {
      accelerator: "Alt+Space",
      registered: true,
      failure: null,
      voice: { accelerator: "", registered: false, failure: null },
    });

    yield* capture.setShortcutSuppressed(true);
    assert.deepEqual([...registered.keys()], []);
    yield* capture.setShortcutSuppressed(false);
    assert.deepEqual([...registered.keys()], ["Alt+Space"]);

    yield* capture.configure(settings(""));
    assert.deepEqual([...registered.keys()], []);
    assert.deepEqual(yield* capture.state, {
      accelerator: "",
      registered: false,
      failure: null,
      voice: { accelerator: "", registered: false, failure: null },
    });
  }).pipe(
    Effect.provide(layerTest("darwin", { quickCaptureShortcut: "CommandOrControl+Shift+K" })),
  ),
);

it.effect("reports a taken or invalid shortcut", () =>
  Effect.gen(function* () {
    const capture = yield* DesktopQuickCapture.DesktopQuickCapture;
    registerMock.mockReturnValueOnce(false);
    yield* capture.configure(settings("Control+Alt+T"));
    assert.equal((yield* capture.state).failure, "unavailable");

    yield* capture.configure(settings("Banana"));
    assert.equal((yield* capture.state).failure, "invalid");
    assert.equal(registered.size, 0);
  }).pipe(Effect.provide(layerTest("linux"))),
);

it.effect("toggles the capture window and hands focus back on macOS", () =>
  Effect.gen(function* () {
    const capture = yield* DesktopQuickCapture.DesktopQuickCapture;
    yield* capture.configure(settings("Alt+Space"));
    const press = registered.get("Alt+Space")!;

    press();
    yield* Effect.yieldNow;
    assert.equal(windows.length, 1);
    const window = windows[0]!;
    assert.equal(yield* capture.sourceFor(window.webContents.id), "https://example.test/invoice");
    assert.equal(yield* capture.sourceFor(87), null);
    assert.equal(window.loadedUrl, "t3code://app/#/capture");
    assert.equal(window.options.type, "panel");
    assert.deepEqual(
      { x: window.options.x, y: window.options.y, width: window.options.width },
      { x: 420, y: 208, width: 600 },
    );

    window.listeners.get("ready-to-show")!();
    assert.equal(window.show.mock.calls.length, 1);

    focusedWindowMock.mockReturnValue(window);
    press();
    assert.equal(window.close.mock.calls.length, 1);
    assert.equal(hideMock.mock.calls.length, 1);

    press();
    yield* Effect.yieldNow;
    assert.equal(windows.length, 2);
  }).pipe(Effect.provide(layerTest("darwin"))),
);

it.effect("leaves the app frontmost when it was already active", () =>
  Effect.gen(function* () {
    const capture = yield* DesktopQuickCapture.DesktopQuickCapture;
    yield* capture.configure(settings("Alt+Space"));
    focusedWindowMock.mockReturnValue({});
    registered.get("Alt+Space")!();
    yield* Effect.yieldNow;
    const window = windows[0]!;
    focusedWindowMock.mockReturnValue(window);
    yield* capture.close;
    assert.equal(window.close.mock.calls.length, 1);
    assert.equal(hideMock.mock.calls.length, 0);
  }).pipe(Effect.provide(layerTest("darwin"))),
);

it.effect("registers voice independently and opens a voice-first panel without a source link", () =>
  Effect.gen(function* () {
    const capture = yield* DesktopQuickCapture.DesktopQuickCapture;
    yield* capture.configure({
      ...settings("Control+Alt+Space"),
      quickCaptureVoiceShortcut: "Control+Alt+Shift+Space",
    });
    assert.deepEqual([...registered.keys()], ["Control+Alt+Space", "Control+Alt+Shift+Space"]);
    registered.get("Control+Alt+Shift+Space")!();
    yield* Effect.yieldNow;
    const window = windows[0]!;
    assert.equal(window.loadedUrl, "t3code://app/#/capture?voice=1");
    assert.equal(yield* capture.sourceFor(window.webContents.id), null);
    assert.equal((yield* capture.state).voice?.registered, true);
    yield* capture.setShortcutSuppressed(true);
    assert.equal(registered.size, 0);
    yield* capture.setShortcutSuppressed(false);
    assert.equal(registered.size, 2);
    yield* capture.configure({
      ...settings("Control+Alt+Space"),
      quickCaptureVoiceShortcut: "Control+Alt+Space",
    });
    assert.equal((yield* capture.state).voice?.failure, "unavailable");
    assert.equal(registered.size, 1);
  }).pipe(Effect.provide(layerTest("darwin"))),
);

it.effect("voice send hands off the exact created thread and closes without hiding T3", () =>
  Effect.gen(function* () {
    const capture = yield* DesktopQuickCapture.DesktopQuickCapture;
    yield* capture.configure({
      ...settings("Control+Alt+Space"),
      quickCaptureVoiceShortcut: "CommandOrControl+Shift+Space",
    });
    registered.get("CommandOrControl+Shift+Space")!();
    yield* Effect.yieldNow;
    const window = windows[0]!;
    focusedWindowMock.mockReturnValue(window);
    const thread = {
      environmentId: EnvironmentId.make("env"),
      threadId: ThreadId.make("created-thread"),
    };
    yield* capture.openThread(thread, 999);
    assert.deepEqual(dispatched, []);
    yield* capture.openThread(thread, window.webContents.id);
    assert.deepEqual(dispatched, [thread]);
    assert.equal(window.close.mock.calls.length, 1);
    assert.equal(hideMock.mock.calls.length, 0);
  }).pipe(Effect.provide(layerTest("darwin"))),
);
