import type { EnvironmentId } from "@t3tools/contracts";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { AnyRouter } from "@tanstack/react-router";
import { msg } from "gt-react";

import { isElectron } from "../env";
import { m } from "../i18n/messages";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { serverEnvironment } from "../state/server";
import {
  base64UrlToBytes,
  describeDevice,
  isIosDevice,
  resolveWebPushSupport,
  sameServerKey,
  type WebPushSupport,
} from "./webPushDevice.logic";

const SERVICE_WORKER_URL = "/sw.js";

export function readWebPushSupport(): WebPushSupport {
  const nav = typeof navigator === "undefined" ? undefined : navigator;
  const standaloneFlag = (nav as (Navigator & { standalone?: boolean }) | undefined)?.standalone;
  return resolveWebPushSupport({
    electron: isElectron,
    secureContext: typeof window !== "undefined" && window.isSecureContext,
    ios: nav !== undefined && isIosDevice(nav.userAgent, nav.maxTouchPoints),
    standalone:
      standaloneFlag === true ||
      (typeof window !== "undefined" && window.matchMedia?.("(display-mode: standalone)").matches),
    serviceWorker: nav !== undefined && "serviceWorker" in nav,
    pushManager: typeof window !== "undefined" && "PushManager" in window,
    notification: typeof Notification !== "undefined",
  });
}

/** This device's subscription, if it has one; never registers the service worker. */
export async function readWebPushSubscription(): Promise<PushSubscription | null> {
  if (readWebPushSupport() !== "supported") return null;
  const registration = await navigator.serviceWorker.getRegistration("/");
  return (await registration?.pushManager.getSubscription()) ?? null;
}

async function call<W, A, E>(
  command: Parameters<typeof runAtomCommand<W, A, E>>[1],
  input: W,
): Promise<A> {
  const result = await runAtomCommand(appAtomRegistry, command, input, { reportFailure: false });
  if (result._tag === "Success") return result.value;
  if (isAtomCommandInterrupted(result)) throw new Error(m(msg("The request was cancelled.")));
  throw new Error(
    thrownErrorMessage(squashAtomCommandFailure(result), m) ??
      m(msg("The server could not complete the push request.")),
  );
}

/**
 * Asks for permission, registers the service worker and subscribes this device with the
 * environment's server key. Call it straight from a tap: iOS only asks inside a user gesture.
 */
export async function subscribeThisDevice(environmentId: EnvironmentId): Promise<PushSubscription> {
  const permission = await Notification.requestPermission();
  if (permission !== "granted") {
    throw new Error(
      m(
        msg(
          "Notifications are blocked for this site. Allow them in the browser or system settings.",
        ),
      ),
    );
  }
  const registration = await navigator.serviceWorker.register(SERVICE_WORKER_URL, { scope: "/" });
  await navigator.serviceWorker.ready;
  const { publicKey } = await call(serverEnvironment.getWebPushPublicKey, {
    environmentId,
    input: {},
  });
  let subscription = await registration.pushManager.getSubscription();
  // A subscription made for another server key cannot be reused; replace it.
  if (
    subscription !== null &&
    !sameServerKey(subscription.options.applicationServerKey, publicKey)
  ) {
    await subscription.unsubscribe();
    subscription = null;
  }
  if (subscription === null) {
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: base64UrlToBytes(publicKey),
    });
  }
  const json = subscription.toJSON();
  const p256dh = json.keys?.p256dh;
  const auth = json.keys?.auth;
  if (json.endpoint === undefined || p256dh === undefined || auth === undefined) {
    throw new Error(m(msg("This browser returned an incomplete push subscription.")));
  }
  await call(serverEnvironment.subscribeWebPush, {
    environmentId,
    input: {
      subscription: { endpoint: json.endpoint, keys: { p256dh, auth } },
      deviceLabel: describeDevice(navigator.userAgent, navigator.maxTouchPoints),
    },
  });
  return subscription;
}

export async function unsubscribeThisDevice(
  environmentId: EnvironmentId,
  subscription: PushSubscription,
): Promise<void> {
  const endpoint = subscription.endpoint;
  await subscription.unsubscribe();
  await call(serverEnvironment.unsubscribeWebPush, { environmentId, input: { endpoint } });
}

export function sendTestToThisDevice(environmentId: EnvironmentId, subscription: PushSubscription) {
  return call(serverEnvironment.sendWebPushTest, {
    environmentId,
    input: { endpoint: subscription.endpoint },
  });
}

/** A tapped notification asks an open app to go to its thread without reloading the page. */
export function startWebPushNavigation(router: AnyRouter): void {
  if (isElectron || typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
  navigator.serviceWorker.addEventListener("message", (event: MessageEvent) => {
    const data: unknown = event.data;
    if (typeof data !== "object" || data === null) return;
    const { type, url } = data as { type?: unknown; url?: unknown };
    if (type !== "t3:navigate" || typeof url !== "string" || !URL.canParse(url)) return;
    const target = new URL(url);
    if (target.origin !== window.location.origin) return;
    void router.navigate({ href: `${target.pathname}${target.search}${target.hash}` });
  });
}
