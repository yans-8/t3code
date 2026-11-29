import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { HttpClient, HttpClientResponse } from "effect/http";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import { isUsableVapidKeyPair } from "./WebPushCrypto.ts";
import * as WebPush from "./WebPush.ts";
import * as WebPushStore from "./WebPushStore.ts";

// A real browser key pair (RFC 8291's user agent), so the server can encrypt to it.
const KEYS = {
  p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
  auth: "BTBZMqHH6r4Tts7J_aSIgg",
};
const APPLE = "https://web.push.apple.com/QGuQyavXutnMH6";
const CHROME = "https://fcm.googleapis.com/fcm/send/abc:def";

interface Posted {
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly bytes: number;
}

/** A push service that answers each endpoint with its status (201 by default). */
const pushService = (posted: Array<Posted>, statusFor: (url: string) => number = () => 201) =>
  Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request) =>
      Effect.sync(() => {
        posted.push({
          url: request.url,
          headers: request.headers,
          bytes: request.body._tag === "Uint8Array" ? request.body.body.length : 0,
        });
        return HttpClientResponse.fromWeb(
          request,
          new Response(null, { status: statusFor(request.url) }),
        );
      }),
    ),
  );

const withService = <A, E>(
  run: (input: {
    readonly service: WebPush.WebPush["Service"];
    readonly store: WebPushStore.WebPushStore["Service"];
    readonly filePath: string;
  }) => Effect.Effect<A, E>,
  layers: { readonly posted: Array<Posted>; readonly statusFor?: (url: string) => number },
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const dir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-web-push-" });
    const filePath = path.join(dir, WebPushStore.WEB_PUSH_FILE_NAME);
    const store = yield* WebPushStore.make(filePath);
    const service = yield* WebPush.WebPush.pipe(
      Effect.provide(
        WebPush.layer.pipe(
          Layer.provide(
            Layer.mergeAll(
              Layer.succeed(WebPushStore.WebPushStore, store),
              pushService(layers.posted, layers.statusFor),
            ),
          ),
        ),
      ),
    );
    return yield* run({ service, store, filePath });
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

describe("WebPushStore", () => {
  it.effect("creates one key pair on first use, in a file only its owner can read", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const dir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-web-push-store-" });
      const filePath = path.join(dir, "state", WebPushStore.WEB_PUSH_FILE_NAME);
      const first = yield* (yield* WebPushStore.make(filePath)).read;
      assert.isTrue(isUsableVapidKeyPair(first.vapid));
      const info = yield* fs.stat(filePath);
      assert.strictEqual(info.mode & 0o777, 0o600);
      // A second server process reads the same identity rather than minting another.
      const again = yield* (yield* WebPushStore.make(filePath)).read;
      assert.strictEqual(again.vapid.publicKey, first.vapid.publicKey);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("keeps one subscription per endpoint and forgets removed ones across reloads", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const dir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-web-push-store-" });
      const filePath = path.join(dir, WebPushStore.WEB_PUSH_FILE_NAME);
      const store = yield* WebPushStore.make(filePath);
      yield* store.upsert({ endpoint: APPLE, keys: KEYS }, "iPhone", "2026-11-28T00:00:00.000Z");
      yield* store.upsert(
        { endpoint: APPLE, keys: KEYS },
        " iPhone Safari ",
        "2026-11-28T01:00:00.000Z",
      );
      yield* store.upsert({ endpoint: CHROME, keys: KEYS }, "Dia", "2026-11-28T02:00:00.000Z");
      assert.deepStrictEqual(
        (yield* store.read).subscriptions.map((entry) => [entry.endpoint, entry.deviceLabel]),
        [
          [APPLE, "iPhone Safari"],
          [CHROME, "Dia"],
        ],
      );
      assert.strictEqual(yield* store.remove([APPLE, "https://unknown.example"]), 1);
      const reloaded = yield* (yield* WebPushStore.make(filePath)).read;
      assert.deepStrictEqual(
        reloaded.subscriptions.map((entry) => entry.endpoint),
        [CHROME],
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("replaces a damaged file with a fresh identity", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const dir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-web-push-store-" });
      const filePath = path.join(dir, WebPushStore.WEB_PUSH_FILE_NAME);
      yield* fs.writeFileString(filePath, "{not json");
      const state = yield* (yield* WebPushStore.make(filePath)).read;
      assert.isTrue(isUsableVapidKeyPair(state.vapid));
      assert.deepStrictEqual(state.subscriptions, []);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});

describe("WebPush", () => {
  it.effect("refuses an endpoint that is not a browser push service", () => {
    const posted: Array<Posted> = [];
    return withService(
      ({ service, store }) =>
        Effect.gen(function* () {
          const error = yield* service
            .subscribe({
              subscription: { endpoint: "https://internal.example/hook", keys: KEYS },
              deviceLabel: "x",
            })
            .pipe(Effect.flip);
          assert.strictEqual(error.reason, "unsupported-endpoint");
          assert.deepStrictEqual((yield* store.read).subscriptions, []);
        }),
      { posted },
    );
  });

  it.effect(
    "posts an encrypted, VAPID-signed message and forgets subscriptions that are gone",
    () => {
      const posted: Array<Posted> = [];
      return withService(
        ({ service, store }) =>
          Effect.gen(function* () {
            yield* service.subscribe({
              subscription: { endpoint: APPLE, keys: KEYS },
              deviceLabel: "iPhone",
            });
            yield* service.subscribe({
              subscription: { endpoint: CHROME, keys: KEYS },
              deviceLabel: "Dia",
            });
            const result = yield* service.send(
              { title: "Hulken reply", body: "Approve a command", tag: "t", url: "/env/thread" },
              { topic: "env:thread" },
            );
            assert.deepStrictEqual(result, { sent: 1, removed: 1, failed: 0 });
            assert.deepStrictEqual(
              (yield* store.read).subscriptions.map((entry) => entry.endpoint),
              [CHROME],
            );
            const apple = posted.find((request) => request.url === APPLE);
            assert.isDefined(apple);
            assert.strictEqual(apple?.headers["content-encoding"], "aes128gcm");
            assert.strictEqual(apple?.headers.ttl, "14400");
            assert.strictEqual(apple?.headers.urgency, "high");
            assert.match(apple?.headers.topic ?? "", /^[A-Za-z0-9_-]{22}$/u);
            assert.match(apple?.headers.authorization ?? "", /^vapid t=[^.]+\.[^.]+\.[^,]+, k=/u);
            // 86-byte header, at least the delimiter and the 16-byte tag.
            assert.isAbove(apple?.bytes ?? 0, 86 + 17);
          }),
        { posted, statusFor: (url) => (url === APPLE ? 410 : 201) },
      );
    },
  );

  it.effect(
    "sends a test to one device only when asked, and says when it is not subscribed",
    () => {
      const posted: Array<Posted> = [];
      return withService(
        ({ service }) =>
          Effect.gen(function* () {
            yield* service.subscribe({
              subscription: { endpoint: APPLE, keys: KEYS },
              deviceLabel: "iPhone",
            });
            yield* service.subscribe({
              subscription: { endpoint: CHROME, keys: KEYS },
              deviceLabel: "Dia",
            });
            const result = yield* service.sendTest({ endpoint: CHROME });
            assert.deepStrictEqual(result, { sent: 1, removed: 0, failed: 0 });
            assert.deepStrictEqual(
              posted.map((request) => request.url),
              [CHROME],
            );
            const error = yield* service.sendTest({ endpoint: `${CHROME}x` }).pipe(Effect.flip);
            assert.strictEqual(error.reason, "not-subscribed");
            assert.strictEqual((yield* service.sendTest({})).sent, 2);
          }),
        { posted },
      );
    },
  );

  it.effect("counts a push service error as failed and keeps the subscription", () => {
    const posted: Array<Posted> = [];
    return withService(
      ({ service, store }) =>
        Effect.gen(function* () {
          yield* service.subscribe({
            subscription: { endpoint: CHROME, keys: KEYS },
            deviceLabel: "Dia",
          });
          const result = yield* service.sendTest({});
          assert.deepStrictEqual(result, { sent: 0, removed: 0, failed: 1 });
          assert.strictEqual((yield* store.read).subscriptions.length, 1);
        }),
      { posted, statusFor: () => 500 },
    );
  });
});

describe("encodeNotificationPayload", () => {
  it("clips long text so the message fits one record", () => {
    const bytes = WebPush.encodeNotificationPayload({
      title: "t".repeat(5000),
      body: "b".repeat(5000),
      tag: "tag",
      url: "/env/thread",
    });
    const decoded = JSON.parse(new TextDecoder().decode(bytes));
    assert.strictEqual(decoded.title.length, 400);
    assert.strictEqual(decoded.url, "/env/thread");
  });

  it("accepts only browser push services", () => {
    assert.isTrue(WebPush.isKnownPushServiceEndpoint(APPLE));
    assert.isTrue(WebPush.isKnownPushServiceEndpoint(CHROME));
    assert.isTrue(
      WebPush.isKnownPushServiceEndpoint("https://updates.push.services.mozilla.com/wpush/v2/x"),
    );
    assert.isFalse(WebPush.isKnownPushServiceEndpoint("https://evilpush.apple.com.example/x"));
    assert.isFalse(WebPush.isKnownPushServiceEndpoint("http://fcm.googleapis.com/x"));
    assert.isFalse(WebPush.isKnownPushServiceEndpoint("not a url"));
  });
});
