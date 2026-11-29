import {
  WebPushError,
  type WebPushNotificationPayload,
  type WebPushPublicKey,
  type WebPushSendResult,
  type WebPushSendTestInput,
  type WebPushSubscribeInput,
  type WebPushUnsubscribeInput,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { HttpClient, HttpClientRequest } from "effect/http";
import * as Layer from "effect/Layer";

import {
  encryptWebPushPayload,
  MAX_WEB_PUSH_PLAINTEXT_BYTES,
  vapidAuthorization,
  webPushTopic,
} from "./WebPushCrypto.ts";
import { type StoredWebPushSubscription, WebPushStore } from "./WebPushStore.ts";

// Push services want a contact for the sender; Apple rejects anything but a mailto: or https: URL.
const VAPID_SUBJECT = "https://github.com/pingdotgg/t3code";
// A wait older than this is no longer news; the push service drops it rather than deliver it late.
const TTL_SECONDS = 4 * 60 * 60;
const DELIVERY_TIMEOUT = "10 seconds";
const MAX_TEXT_LENGTH = 400;

/**
 * Push services browsers use. The server posts to the endpoint a subscriber hands it, so it
 * only posts to these rather than to any https URL a client names.
 */
const PUSH_SERVICE_HOST_SUFFIXES = [
  "push.apple.com",
  "fcm.googleapis.com",
  "android.googleapis.com",
  "push.services.mozilla.com",
  "notify.windows.com",
];

export function isKnownPushServiceEndpoint(endpoint: string): boolean {
  if (!URL.canParse(endpoint)) return false;
  const url = new URL(endpoint);
  if (url.protocol !== "https:") return false;
  const host = url.hostname.toLowerCase();
  return PUSH_SERVICE_HOST_SUFFIXES.some(
    (suffix) => host === suffix || host.endsWith(`.${suffix}`),
  );
}

const clip = (text: string) =>
  text.length > MAX_TEXT_LENGTH ? `${text.slice(0, MAX_TEXT_LENGTH - 1)}…` : text;

/** The JSON the service worker reads, clipped so it always fits one encrypted record. */
export function encodeNotificationPayload(payload: WebPushNotificationPayload): Uint8Array {
  const bytes = new TextEncoder().encode(
    JSON.stringify({ ...payload, title: clip(payload.title), body: clip(payload.body) }),
  );
  if (bytes.length <= MAX_WEB_PUSH_PLAINTEXT_BYTES) return bytes;
  return new TextEncoder().encode(
    JSON.stringify({ title: clip(payload.title), body: "", tag: payload.tag, url: "/" }),
  );
}

type DeliveryOutcome = "sent" | "gone" | "failed";

export class WebPush extends Context.Service<
  WebPush,
  {
    readonly getPublicKey: () => Effect.Effect<WebPushPublicKey, WebPushError>;
    readonly subscribe: (input: WebPushSubscribeInput) => Effect.Effect<void, WebPushError>;
    readonly unsubscribe: (input: WebPushUnsubscribeInput) => Effect.Effect<void, WebPushError>;
    readonly sendTest: (
      input: WebPushSendTestInput,
    ) => Effect.Effect<WebPushSendResult, WebPushError>;
    /** Whether any device is subscribed, so callers can skip building a notification. */
    readonly hasSubscriptions: Effect.Effect<boolean>;
    /** Delivers one notification to every subscribed device; `topic` lets repeats replace. */
    readonly send: (
      payload: WebPushNotificationPayload,
      options?: { readonly topic?: string; readonly endpoint?: string },
    ) => Effect.Effect<WebPushSendResult, WebPushError>;
  }
>()("t3/webPush/WebPush") {}

const make = Effect.gen(function* () {
  const store = yield* WebPushStore;
  const http = yield* HttpClient.HttpClient;

  const deliver = Effect.fnUntraced(function* (
    subscription: StoredWebPushSubscription,
    plaintext: Uint8Array,
    topic: string | undefined,
  ) {
    const { vapid } = yield* store.read;
    const nowSeconds = Math.floor(DateTime.toEpochMillis(yield* DateTime.now) / 1000);
    const body = encryptWebPushPayload({
      plaintext,
      p256dh: subscription.keys.p256dh,
      auth: subscription.keys.auth,
    });
    const request = HttpClientRequest.post(subscription.endpoint).pipe(
      HttpClientRequest.setHeaders({
        Authorization: vapidAuthorization({
          endpoint: subscription.endpoint,
          subject: VAPID_SUBJECT,
          keys: vapid,
          nowSeconds,
        }),
        TTL: String(TTL_SECONDS),
        Urgency: "high",
        "Content-Encoding": "aes128gcm",
        ...(topic === undefined ? {} : { Topic: topic }),
      }),
      HttpClientRequest.bodyUint8Array(body, "application/octet-stream"),
    );
    const response = yield* http.execute(request).pipe(Effect.timeout(DELIVERY_TIMEOUT));
    if (response.status >= 200 && response.status < 300) return "sent" as const;
    // The browser dropped the subscription: forget it so it is not tried again.
    if (response.status === 404 || response.status === 410) return "gone" as const;
    const detail = yield* response.text.pipe(Effect.orElseSucceed(() => ""));
    yield* Effect.logWarning("push service refused a notification", {
      host: new URL(subscription.endpoint).host,
      status: response.status,
      detail: detail.slice(0, 200),
    });
    return "failed" as const;
  });

  const send: WebPush["Service"]["send"] = Effect.fn("WebPush.send")(function* (payload, options) {
    const { subscriptions } = yield* store.read;
    const targets = subscriptions.filter(
      (subscription) =>
        isKnownPushServiceEndpoint(subscription.endpoint) &&
        (options?.endpoint === undefined || subscription.endpoint === options.endpoint),
    );
    const plaintext = encodeNotificationPayload(payload);
    const topic = options?.topic === undefined ? undefined : webPushTopic(options.topic);
    const outcomes = yield* Effect.forEach(
      targets,
      (subscription) =>
        deliver(subscription, plaintext, topic).pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("delivering a push notification failed", {
              host: new URL(subscription.endpoint).host,
              cause,
            }).pipe(Effect.as<DeliveryOutcome>("failed")),
          ),
          Effect.map((outcome) => [subscription.endpoint, outcome] as const),
        ),
      { concurrency: 4 },
    );
    const gone = outcomes.flatMap(([endpoint, outcome]) => (outcome === "gone" ? [endpoint] : []));
    const removed = gone.length === 0 ? 0 : yield* store.remove(gone);
    return {
      sent: outcomes.filter(([, outcome]) => outcome === "sent").length,
      removed,
      failed: outcomes.filter(([, outcome]) => outcome === "failed").length,
    };
  });

  const getPublicKey: WebPush["Service"]["getPublicKey"] = () =>
    store.read.pipe(Effect.map((state) => ({ publicKey: state.vapid.publicKey })));

  const subscribe: WebPush["Service"]["subscribe"] = Effect.fn("WebPush.subscribe")(
    function* (input) {
      if (!isKnownPushServiceEndpoint(input.subscription.endpoint)) {
        return yield* new WebPushError({ reason: "unsupported-endpoint" });
      }
      const now = DateTime.formatIso(yield* DateTime.now);
      yield* store.upsert(input.subscription, input.deviceLabel, now);
    },
  );

  const unsubscribe: WebPush["Service"]["unsubscribe"] = (input) =>
    store.remove([input.endpoint]).pipe(Effect.asVoid);

  const sendTest: WebPush["Service"]["sendTest"] = Effect.fn("WebPush.sendTest")(function* (input) {
    if (input.endpoint !== undefined) {
      const { subscriptions } = yield* store.read;
      if (!subscriptions.some((subscription) => subscription.endpoint === input.endpoint)) {
        return yield* new WebPushError({ reason: "not-subscribed" });
      }
    }
    return yield* send(
      {
        title: "T3 Code",
        body: "Test notification. Threads that need you will show up like this.",
        tag: "t3-web-push-test",
        url: "/",
      },
      input.endpoint === undefined ? {} : { endpoint: input.endpoint },
    );
  });

  const hasSubscriptions: WebPush["Service"]["hasSubscriptions"] = store.read.pipe(
    Effect.map((state) => state.subscriptions.length > 0),
    Effect.orElseSucceed(() => false),
  );

  return WebPush.of({ getPublicKey, subscribe, unsubscribe, sendTest, hasSubscriptions, send });
});

export const layer = Layer.effect(WebPush, make);
