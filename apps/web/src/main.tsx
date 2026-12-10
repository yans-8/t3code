import React from "react";
import ReactDOM from "react-dom/client";
import { QUICK_CAPTURE_PATH } from "@t3tools/contracts";

import "./index.css";

import { trackKeyboardLayout } from "./keyboardLayout";
import { hasCloudPublicConfig, resolveCloudPublicConfig } from "./cloud/publicConfig";
import { isElectron } from "./env";
import { startAppServices } from "./appInit";
import { AppRoot } from "./AppRoot";
import { whenLocaleReady } from "./i18n/runtime";
import { chunkLoadState } from "./lib/chunkReloadGuard";

// Apple platforms default to -apple-system (SF Pro); only pull the bundled Inter webfont
// eagerly on non-Apple platforms. Custom Inter choices on Apple load on demand in appInit.tsx.
const isApplePlatform =
  typeof navigator !== "undefined" &&
  typeof navigator.platform === "string" &&
  /mac|iphone|ipad|ipod/i.test(navigator.platform);
if (!isApplePlatform) {
  void import("@fontsource-variable/inter");
}

const stopTrackingKeyboardLayout = trackKeyboardLayout();
import.meta.hot?.dispose(stopTrackingKeyboardLayout);

const router = startAppServices();

const cloudConfig = resolveCloudPublicConfig();
const { clerkPublishableKey } = cloudConfig;

const app = <AppRoot router={router} />;

const isQuickCaptureRoute =
  router.state?.location?.pathname === QUICK_CAPTURE_PATH ||
  (typeof window !== "undefined" &&
    typeof window.location?.hash === "string" &&
    window.location.hash.startsWith(`#${QUICK_CAPTURE_PATH}`));

// Split by runtime to keep Clerk out of local startup, Quick Capture, and clerk-js out of browser builds.
const managedAuthShellModule =
  !isQuickCaptureRoute && hasCloudPublicConfig(cloudConfig)
    ? isElectron
      ? import("./components/clerk/ElectronManagedAuthShell")
      : import("./components/clerk/BrowserManagedAuthShell")
    : null;

const initialRouteLoad = router.load();
if (isElectron) {
  // Preload the /_chat route chunk while Electron's root auth check waits on the local server.
  const chatRoute = router.routesById["/_chat"];
  const { matchedRoutes } = router.getMatchedRoutes(router.state.location.pathname);
  if (matchedRoutes.includes(chatRoute)) {
    void router.loadRouteChunk(chatRoute)?.catch(() => undefined);
  }
}

export const startup = Promise.all([
  managedAuthShellModule?.then((module) => module.default) ?? null,
  // Chained so settings have usually hydrated; English resolves without a chunk load.
  initialRouteLoad.then(whenLocaleReady),
])
  .then(([ManagedAuthShell]) => {
    // Route chunk failures resolve router.load() and surface later through the error boundary.
    if (chunkLoadState.reloadScheduled) return;
    ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
      <React.StrictMode>
        {ManagedAuthShell && clerkPublishableKey ? (
          <ManagedAuthShell publishableKey={clerkPublishableKey}>{app}</ManagedAuthShell>
        ) : (
          app
        )}
      </React.StrictMode>,
    );
  })
  .catch((error: unknown) => {
    if (chunkLoadState.reloadScheduled) return;
    throw error;
  });
