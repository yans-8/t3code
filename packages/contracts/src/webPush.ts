import * as Schema from "effect/Schema";

import { ClientSettingsSchema } from "./settings.ts";

const WEB_PUSH_DEVICE_LABEL_MAX_LENGTH = 80;
// Browsers' endpoints are a few hundred characters; this only bounds what the file stores.
const WEB_PUSH_ENDPOINT_MAX_LENGTH = 2048;
const WEB_PUSH_KEY_MAX_LENGTH = 256;

const WebPushKey = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(WEB_PUSH_KEY_MAX_LENGTH),
);

/** A browser's `PushSubscription.toJSON()`, the parts the server needs to encrypt and deliver. */
export const WebPushSubscription = Schema.Struct({
  endpoint: Schema.String.check(
    Schema.isMinLength(1),
    Schema.isMaxLength(WEB_PUSH_ENDPOINT_MAX_LENGTH),
    Schema.isPattern(/^https:\/\//u),
  ),
  keys: Schema.Struct({
    /** The browser's P-256 public key, base64url. */
    p256dh: WebPushKey,
    /** The browser's 16-byte authentication secret, base64url. */
    auth: WebPushKey,
  }),
});
export type WebPushSubscription = typeof WebPushSubscription.Type;

export const WebPushSubscribeInput = Schema.Struct({
  subscription: WebPushSubscription,
  deviceLabel: Schema.String.check(Schema.isMaxLength(WEB_PUSH_DEVICE_LABEL_MAX_LENGTH)),
});
export type WebPushSubscribeInput = typeof WebPushSubscribeInput.Type;

export const WebPushUnsubscribeInput = Schema.Struct({
  endpoint: WebPushSubscription.fields.endpoint,
});
export type WebPushUnsubscribeInput = typeof WebPushUnsubscribeInput.Type;

export const WebPushSendTestInput = Schema.Struct({
  /** Only this device; every subscribed device when absent. */
  endpoint: Schema.optionalKey(WebPushSubscription.fields.endpoint),
});
export type WebPushSendTestInput = typeof WebPushSendTestInput.Type;

export const WebPushPublicKey = Schema.Struct({
  /** The server's VAPID public key, base64url, for `pushManager.subscribe`. */
  publicKey: Schema.String,
});
export type WebPushPublicKey = typeof WebPushPublicKey.Type;

export const WebPushSendResult = Schema.Struct({
  sent: Schema.Number,
  /** Subscriptions the push service reported gone (404 or 410), now forgotten. */
  removed: Schema.Number,
  failed: Schema.Number,
});
export type WebPushSendResult = typeof WebPushSendResult.Type;

/** What a push carries to the service worker, which shows it as a notification. */
export const WebPushNotificationPayload = Schema.Struct({
  title: Schema.String,
  body: Schema.String,
  /** Repeats with the same tag replace each other on the device. */
  tag: Schema.String,
  /** The app route to open on tap, relative to the app's origin. */
  url: Schema.String,
});
export type WebPushNotificationPayload = typeof WebPushNotificationPayload.Type;

export const WebPushFailure = Schema.Literals([
  "storage",
  "not-subscribed",
  "unsupported-endpoint",
]);
export type WebPushFailure = typeof WebPushFailure.Type;

export class WebPushError extends Schema.TaggedError<WebPushError>()("WebPushError", {
  reason: WebPushFailure,
  cause: Schema.optional(Schema.Defect()),
}) {
  override get message(): string {
    switch (this.reason) {
      case "storage":
        return "The server could not read or save its push notification keys.";
      case "not-subscribed":
        return "This device is not subscribed to push notifications.";
      case "unsupported-endpoint":
        return "This browser's push service is not one T3 Code sends to.";
    }
  }
}

/** The desktop app's saved client settings on the server's host, or null when it has none. */
export const HostClientSettings = Schema.NullOr(ClientSettingsSchema);
export type HostClientSettings = typeof HostClientSettings.Type;
