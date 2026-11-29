import { WebPushError, WebPushSubscription } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as ServerConfig from "../config.ts";
import { generateVapidKeys, isUsableVapidKeyPair, type VapidKeys } from "./WebPushCrypto.ts";

/** The server's push identity and the browsers subscribed to it, in one 0600 JSON file. */
export const WEB_PUSH_FILE_NAME = "web-push.json";
// A personal server has a handful of devices; this bounds a runaway client, not real use.
const MAX_SUBSCRIPTIONS = 32;

export const StoredWebPushSubscription = Schema.Struct({
  ...WebPushSubscription.fields,
  deviceLabel: Schema.String,
  createdAt: Schema.String,
});
export type StoredWebPushSubscription = typeof StoredWebPushSubscription.Type;

const WebPushFile = Schema.Struct({
  vapid: Schema.Struct({ publicKey: Schema.String, privateKey: Schema.String }),
  subscriptions: Schema.Array(StoredWebPushSubscription),
});
type WebPushFile = typeof WebPushFile.Type;

const decodeFile = Schema.decodeUnknownEffect(Schema.fromJsonString(WebPushFile));
const encodeFile = Schema.encodeEffect(Schema.fromJsonString(WebPushFile));

export interface WebPushState {
  readonly vapid: VapidKeys;
  readonly subscriptions: ReadonlyArray<StoredWebPushSubscription>;
}

export class WebPushStore extends Context.Service<
  WebPushStore,
  {
    /** The key pair, created and saved on first use. */
    readonly read: Effect.Effect<WebPushState, WebPushError>;
    /** Adds or refreshes a subscription by endpoint, keeping the newest when over the cap. */
    readonly upsert: (
      subscription: WebPushSubscription,
      deviceLabel: string,
      createdAt: string,
    ) => Effect.Effect<void, WebPushError>;
    /** Forgets the given endpoints; returns how many were stored. */
    readonly remove: (endpoints: ReadonlyArray<string>) => Effect.Effect<number, WebPushError>;
  }
>()("t3/webPush/WebPushStore") {}

const storageError = (cause: unknown) => new WebPushError({ reason: "storage", cause });

export const make = Effect.fnUntraced(function* (filePath: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const lock = yield* Semaphore.make(1);
  let cached: WebPushState | null = null;

  const write = Effect.fnUntraced(function* (state: WebPushState) {
    const raw = yield* encodeFile(state satisfies WebPushFile);
    yield* fileSystem.makeDirectory(path.dirname(filePath), { recursive: true });
    const tempPath = `${filePath}.tmp-${process.pid}`;
    yield* fileSystem.writeFileString(tempPath, `${raw}\n`, { mode: 0o600 });
    // writeFile keeps the mode of a file left by a crashed write, so set it before publishing.
    yield* fileSystem.chmod(tempPath, 0o600);
    yield* fileSystem.rename(tempPath, filePath);
    cached = state;
  });

  const load = Effect.gen(function* () {
    if (cached !== null) return cached;
    const exists = yield* fileSystem.exists(filePath);
    const stored = exists
      ? yield* fileSystem.readFileString(filePath).pipe(
          Effect.flatMap(decodeFile),
          // A damaged file costs the subscriptions, which devices renew on their next visit.
          Effect.catchTags({ SchemaError: () => Effect.succeed(null) }),
        )
      : null;
    if (stored !== null && isUsableVapidKeyPair(stored.vapid)) {
      cached = stored;
      return stored;
    }
    const fresh: WebPushState = { vapid: generateVapidKeys(), subscriptions: [] };
    yield* write(fresh);
    return fresh;
  });

  const locked = <A, E>(effect: Effect.Effect<A, E>) =>
    lock.withPermits(1)(effect).pipe(Effect.mapError(storageError));

  const read: WebPushStore["Service"]["read"] = locked(load);

  const upsert: WebPushStore["Service"]["upsert"] = (subscription, deviceLabel, createdAt) =>
    locked(
      Effect.gen(function* () {
        const state = yield* load;
        const others = state.subscriptions.filter(
          (stored) => stored.endpoint !== subscription.endpoint,
        );
        const entry: StoredWebPushSubscription = {
          endpoint: subscription.endpoint,
          keys: { p256dh: subscription.keys.p256dh, auth: subscription.keys.auth },
          deviceLabel: deviceLabel.trim(),
          createdAt,
        };
        yield* write({
          vapid: state.vapid,
          subscriptions: [...others, entry].slice(-MAX_SUBSCRIPTIONS),
        });
      }),
    );

  const remove: WebPushStore["Service"]["remove"] = (endpoints) =>
    locked(
      Effect.gen(function* () {
        const state = yield* load;
        const gone = new Set(endpoints);
        const kept = state.subscriptions.filter((stored) => !gone.has(stored.endpoint));
        const removed = state.subscriptions.length - kept.length;
        if (removed > 0) yield* write({ vapid: state.vapid, subscriptions: kept });
        return removed;
      }),
    );

  return WebPushStore.of({ read, upsert, remove });
});

export const layer = Layer.effect(
  WebPushStore,
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    const path = yield* Path.Path;
    return yield* make(path.join(config.stateDir, WEB_PUSH_FILE_NAME));
  }),
);
