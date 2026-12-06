import {
  DEFAULT_CLIENT_SETTINGS,
  QUICK_CAPTURE_PATH,
  parseQuickCaptureAccelerator,
  quickCaptureWindowBounds,
  type ClientSettings,
  type DesktopQuickCaptureFailure,
  type DesktopQuickCaptureState,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import * as Electron from "electron";

import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import { getDesktopUrl } from "../electron/ElectronProtocol.ts";
import * as ElectronWindow from "../electron/ElectronWindow.ts";
import { trustAppRenderer } from "../ipc/DesktopIpc.ts";
import * as DesktopClientSettings from "../settings/DesktopClientSettings.ts";

import { readCaptureSource } from "./captureSource.ts";

const WINDOW_SIZE = { width: 560, height: 140 };

export class DesktopQuickCapture extends Context.Service<
  DesktopQuickCapture,
  {
    readonly initialize: Effect.Effect<void>;
    readonly configure: (settings: ClientSettings) => Effect.Effect<void>;
    readonly state: Effect.Effect<DesktopQuickCaptureState>;
    readonly sourceFor: (senderId?: number) => Effect.Effect<string | null>;
    readonly setShortcutSuppressed: (suppressed: boolean) => Effect.Effect<void>;
    readonly close: Effect.Effect<void>;
  }
>()("@t3tools/desktop/quickCapture/DesktopQuickCapture") {}

const make = Effect.gen(function* () {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const clientSettings = yield* DesktopClientSettings.DesktopClientSettings;
  const electronWindow = yield* ElectronWindow.ElectronWindow;
  const runFork = Effect.runForkWith(yield* Effect.context<never>());
  const applicationUrl = getDesktopUrl(environment.isDevelopment);
  const darwin = environment.platform === "darwin";

  let accelerator = "";
  let registeredAccelerator: string | null = null;
  let failure: DesktopQuickCaptureFailure | null = null;
  let suppressed = false;
  let captureWindow: Electron.BrowserWindow | null = null;
  let opening = false;
  let source: Promise<string | null> | null = null;
  // macOS keeps T3 active after its last window closes; hiding it hands focus back.
  let hideAppOnClose = false;

  const liveWindow = () =>
    captureWindow !== null && !captureWindow.isDestroyed() ? captureWindow : null;

  const closeWindow = () => {
    const window = liveWindow();
    if (!window) return;
    // Not when the user moved on to another T3 window meanwhile.
    const hide = hideAppOnClose && Electron.BrowserWindow.getFocusedWindow() === window;
    window.close();
    if (hide) Electron.app.hide();
  };

  const openWindow = Effect.gen(function* () {
    hideAppOnClose = darwin && Electron.BrowserWindow.getFocusedWindow() === null;
    source = hideAppOnClose ? readCaptureSource() : null;
    const display = Electron.screen.getDisplayNearestPoint(Electron.screen.getCursorScreenPoint());
    const window = yield* electronWindow.create(
      {
        ...quickCaptureWindowBounds(display.workArea, WINDOW_SIZE),
        show: false,
        frame: false,
        resizable: false,
        minimizable: false,
        maximizable: false,
        fullscreenable: false,
        skipTaskbar: true,
        alwaysOnTop: true,
        title: environment.displayName,
        backgroundColor: Electron.nativeTheme.shouldUseDarkColors ? "#000000" : "#ffffff",
        // A panel floats over fullscreen apps on every Space without reordering the app's windows.
        ...(darwin ? { type: "panel" as const } : {}),
        webPreferences: {
          preload: environment.preloadPath,
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
        },
      },
      { auxiliary: true },
    );
    captureWindow = window;
    const revoke = trustAppRenderer(window.webContents);
    window.setAlwaysOnTop(true, darwin ? "floating" : "normal");
    window.setVisibleOnAllWorkspaces(true, {
      visibleOnFullScreen: true,
      // Electron's temporary UIElement transformation would remove the app from the Dock.
      skipTransformProcessType: true,
    });
    window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    window.webContents.on("will-navigate", (event) => event.preventDefault());
    window.once("ready-to-show", () => {
      if (window.isDestroyed()) return;
      window.show();
      window.focus();
    });
    window.once("closed", () => {
      revoke();
      if (captureWindow === window) {
        captureWindow = null;
        source = null;
      }
    });
    void window.loadURL(`${applicationUrl}#${QUICK_CAPTURE_PATH}`).catch(() => undefined);
  }).pipe(
    Effect.catch((error) => Effect.logWarning("Could not open quick capture.", error)),
    Effect.ensuring(
      Effect.sync(() => {
        opening = false;
      }),
    ),
  );

  const onShortcut = () => {
    const window = liveWindow();
    if (window) {
      if (window.isFocused()) {
        closeWindow();
      } else {
        window.show();
        window.focus();
      }
      return;
    }
    if (opening) return;
    opening = true;
    runFork(openWindow);
  };

  const unregister = () => {
    if (registeredAccelerator === null) return;
    Electron.globalShortcut.unregister(registeredAccelerator);
    registeredAccelerator = null;
  };

  const register = () => {
    unregister();
    failure = null;
    if (accelerator === "" || suppressed) return;
    if (parseQuickCaptureAccelerator(accelerator) === null) {
      failure = "invalid";
      return;
    }
    try {
      if (Electron.globalShortcut.register(accelerator, onShortcut)) {
        registeredAccelerator = accelerator;
      } else {
        failure = "unavailable";
      }
    } catch {
      failure = "unavailable";
    }
  };

  const configure = Effect.fn("desktop.quickCapture.configure")(function* (
    settings: ClientSettings,
  ) {
    if (settings.quickCaptureShortcut === accelerator) return;
    yield* Effect.sync(() => {
      accelerator = settings.quickCaptureShortcut;
      register();
    });
  });

  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      unregister();
      liveWindow()?.destroy();
    }),
  );

  return DesktopQuickCapture.of({
    initialize: clientSettings.get.pipe(
      Effect.map(Option.getOrElse(() => DEFAULT_CLIENT_SETTINGS)),
      Effect.flatMap(configure),
      Effect.ignore,
    ),
    configure,
    sourceFor: Effect.fn("DesktopQuickCapture.sourceFor")((senderId?: number) =>
      Effect.promise(() =>
        liveWindow()?.webContents.id === senderId && source ? source : Promise.resolve(null),
      ),
    ),
    state: Effect.sync(() => ({
      accelerator,
      registered: registeredAccelerator !== null,
      failure,
    })),
    setShortcutSuppressed: Effect.fn("desktop.quickCapture.setShortcutSuppressed")(function* (
      next: boolean,
    ) {
      if (next === suppressed) return;
      yield* Effect.sync(() => {
        suppressed = next;
        register();
      });
    }),
    close: Effect.sync(closeWindow),
  });
});

export const layer = Layer.effect(DesktopQuickCapture, make);
