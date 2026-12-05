import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import * as HostClientSettings from "./HostClientSettings.ts";

const readWith = (contents: string | null) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const dir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-host-client-settings-" });
    const filePath = path.join(dir, HostClientSettings.HOST_CLIENT_SETTINGS_FILE_NAME);
    if (contents !== null) yield* fs.writeFileString(filePath, contents);
    return yield* (yield* HostClientSettings.make(filePath)).read;
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

it.effect("reads the desktop app's settings, filling defaults for keys it never saved", () =>
  Effect.gen(function* () {
    const settings = yield* readWith(
      JSON.stringify({ notificationAttentionSound: "rise", stuckThreadMinutes: 15 }),
    );
    assert.strictEqual(settings?.notificationAttentionSound, "rise");
    assert.strictEqual(settings?.stuckThreadMinutes, 15);
    assert.strictEqual(settings?.touchMode, "auto");
  }),
);

it.effect("reads the wrapped shape the desktop app also accepts", () =>
  Effect.gen(function* () {
    const settings = yield* readWith(JSON.stringify({ settings: { chatWidth: "wide" } }));
    assert.strictEqual(settings?.chatWidth, "wide");
  }),
);

it.effect("is null when the desktop app saved nothing or the file does not decode", () =>
  Effect.gen(function* () {
    assert.isNull(yield* readWith(null));
    assert.isNull(yield* readWith("{broken"));
    assert.isNull(yield* readWith(JSON.stringify({ stuckThreadMinutes: "soon" })));
  }),
);

it.effect("reads the API grant balances older desktop builds saved, and nothing otherwise", () =>
  Effect.gen(function* () {
    const readGrants = (contents: string | null) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-host-client-settings-" });
        const filePath = path.join(dir, HostClientSettings.HOST_CLIENT_SETTINGS_FILE_NAME);
        if (contents !== null) yield* fs.writeFileString(filePath, contents);
        return yield* (yield* HostClientSettings.make(filePath)).readLegacyApiGrantSnapshots;
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));
    const yan = {
      remainingUsd: 41.71,
      totalUsd: 200,
      checkedAt: "2026-12-05T05:22:41.113Z",
      expiresOn: "2026-12-08",
      startsOn: "2026-11-08",
      earlier: { remainingUsd: 62.34, checkedAt: "2026-12-01T08:16:12.154Z" },
    };
    assert.deepStrictEqual(
      yield* readGrants(JSON.stringify({ chatWidth: "wide", apiGrantSnapshots: { yan } })),
      { yan },
    );
    assert.deepStrictEqual(yield* readGrants(JSON.stringify({ chatWidth: "wide" })), {});
    assert.deepStrictEqual(yield* readGrants(null), {});
  }),
);
