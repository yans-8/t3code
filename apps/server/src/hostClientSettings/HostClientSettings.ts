import {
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

/** Where the desktop app keeps its client settings: the same state directory the server uses. */
export const HOST_CLIENT_SETTINGS_FILE_NAME = "client-settings.json";

const decodeDocument = Schema.decodeEffect(
  fromLenientJson(Schema.Record(Schema.String, Schema.Unknown)),
);
const decodeSettings = Schema.decodeUnknownEffect(ClientSettingsSchema);

export class HostClientSettings extends Context.Service<
  HostClientSettings,
  {
    /**
     * The desktop app's saved client settings, so a browser opening this server can start from
     * them. Null when the desktop app never saved any here or the file does not decode.
     */
    readonly read: Effect.Effect<HostClientSettingsValue>;
  }
>()("t3/hostClientSettings/HostClientSettings") {}

export const make = Effect.fnUntraced(function* (filePath: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  const read: HostClientSettings["Service"]["read"] = Effect.gen(function* () {
    if (!(yield* fileSystem.exists(filePath))) return null;
    const document = yield* decodeDocument(yield* fileSystem.readFileString(filePath));
    // The desktop app reads both shapes: the settings alone, or wrapped under `settings`.
    return yield* decodeSettings(
      Object.hasOwn(document, "settings") ? document.settings : document,
    );
  }).pipe(
    Effect.catchCause((cause) =>
      Effect.logWarning("reading the desktop app's client settings failed", { cause }).pipe(
        Effect.as(null),
      ),
    ),
  );
  return HostClientSettings.of({ read });
});

export const layer = Layer.effect(
  HostClientSettings,
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    const path = yield* Path.Path;
    return yield* make(path.join(config.stateDir, HOST_CLIENT_SETTINGS_FILE_NAME));
  }),
);
