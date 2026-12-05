import {
  ApiGrantSnapshots,
  ClientSettingsSchema,
  type HostClientSettings as HostClientSettingsValue,
} from "@t3tools/contracts";
import { fromLenientJson } from "@t3tools/shared/schemaJson";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import * as ServerConfig from "../config.ts";
import * as Settings from "../serverSettings.ts";

/** Where the desktop app keeps its client settings: the same state directory the server uses. */
export const HOST_CLIENT_SETTINGS_FILE_NAME = "client-settings.json";

const decodeDocument = Schema.decodeEffect(
  fromLenientJson(Schema.Record(Schema.String, Schema.Unknown)),
);
const decodeSettings = Schema.decodeUnknownEffect(ClientSettingsSchema);
const decodeApiGrantSnapshots = Schema.decodeUnknownEffect(ApiGrantSnapshots);

export class HostClientSettings extends Context.Service<
  HostClientSettings,
  {
    /**
     * The desktop app's saved client settings, so a browser opening this server can start from
     * them. Null when the desktop app never saved any here or the file does not decode.
     */
    readonly read: Effect.Effect<HostClientSettingsValue>;
    /**
     * The API grant balances older desktop builds kept in their client settings, before the host
     * owned them. Empty when there are none or they do not decode.
     */
    readonly readLegacyApiGrantSnapshots: Effect.Effect<ApiGrantSnapshots>;
  }
>()("t3/hostClientSettings/HostClientSettings") {}

export const make = Effect.fnUntraced(function* (filePath: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  // The desktop app reads both shapes: the settings alone, or wrapped under `settings`.
  const readDocument = Effect.gen(function* () {
    if (!(yield* fileSystem.exists(filePath))) return null;
    const document = yield* decodeDocument(yield* fileSystem.readFileString(filePath));
    return Object.hasOwn(document, "settings") ? document.settings : document;
  });
  const read: HostClientSettings["Service"]["read"] = Effect.gen(function* () {
    const document = yield* readDocument;
    return document === null ? null : yield* decodeSettings(document);
  }).pipe(
    Effect.catchCause((cause) =>
      Effect.logWarning("reading the desktop app's client settings failed", { cause }).pipe(
        Effect.as(null),
      ),
    ),
  );
  const readLegacyApiGrantSnapshots = readDocument.pipe(
    Effect.flatMap((document) =>
      document !== null && typeof document === "object" && "apiGrantSnapshots" in document
        ? decodeApiGrantSnapshots(document.apiGrantSnapshots)
        : Effect.succeed({}),
    ),
    Effect.catchCause((cause) =>
      Effect.logWarning("reading the desktop app's saved API grant balances failed", {
        cause,
      }).pipe(Effect.as({})),
    ),
  );
  return HostClientSettings.of({ read, readLegacyApiGrantSnapshots });
});

export const layer = Layer.effect(
  HostClientSettings,
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    const path = yield* Path.Path;
    return yield* make(path.join(config.stateDir, HOST_CLIENT_SETTINGS_FILE_NAME));
  }),
);

/**
 * Moves the API grant balances an older desktop build saved in its client settings into the host's
 * settings once, so the readings and the earlier one behind the spending rate survive.
 */
export const migrateApiGrantSnapshots = Effect.gen(function* () {
  const serverSettings = yield* Settings.ServerSettingsService;
  if ((yield* serverSettings.getSettings).apiGrantSnapshots !== null) return;
  const legacy = yield* (yield* HostClientSettings).readLegacyApiGrantSnapshots;
  yield* serverSettings.updateSettings({ migrateApiGrantSnapshots: legacy });
}).pipe(
  Effect.asVoid,
  Effect.catchCause((cause) =>
    Effect.logWarning("Failed to move saved API grant balances.", cause),
  ),
);
