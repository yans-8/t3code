import { useAtomValue } from "@effect/atom-react";
import type { DesktopEnvironmentBootstrap } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import { readDesktopSecondaryBootstraps } from "./desktopLocal";

const DESKTOP_LOCAL_BOOTSTRAP_FALLBACK_POLL_MS = 15_000;

/**
 * Reads local desktop bootstraps once and updates via the push IPC channel when
 * available. Falls back to a slower visibility-gated poll only when running
 * against a bridge that lacks `onLocalEnvironmentBootstrapsChanged`.
 */
const desktopLocalBootstrapsAtom = Atom.make((get) => {
  const refresh = () => get.setSelf(readDesktopSecondaryBootstraps());
  const subscribePush =
    typeof window !== "undefined"
      ? window.desktopBridge?.onLocalEnvironmentBootstrapsChanged
      : undefined;

  if (subscribePush !== undefined) {
    const unsubscribe = subscribePush(refresh);
    get.addFinalizer(unsubscribe);
  } else {
    const onVisibilityChange = () => {
      if (typeof document !== "undefined" && document.visibilityState === "visible") {
        refresh();
      }
    };
    const interval = setInterval(() => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") {
        return;
      }
      refresh();
    }, DESKTOP_LOCAL_BOOTSTRAP_FALLBACK_POLL_MS);
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onVisibilityChange);
    }
    get.addFinalizer(() => {
      clearInterval(interval);
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisibilityChange);
      }
    });
  }

  return readDesktopSecondaryBootstraps();
}).pipe(Atom.withLabel("desktop-local-bootstraps"));

export function useDesktopLocalBootstraps(): ReadonlyArray<DesktopEnvironmentBootstrap> {
  return useAtomValue(desktopLocalBootstrapsAtom);
}
