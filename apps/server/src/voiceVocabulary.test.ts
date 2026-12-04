import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { readSuperwhisperVocabulary } from "./voiceVocabulary.ts";

it.layer(NodeServices.layer)("Superwhisper vocabulary", (it) => {
  it.effect("reads terms only and distinguishes an empty vocabulary from broken settings", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const home = yield* fs.makeTempDirectoryScoped();
        const directory = path.join(home, "Documents", "superwhisper", "settings");
        const filename = path.join(directory, "settings.json");

        const missing = yield* readSuperwhisperVocabulary(home).pipe(Effect.flip);
        assert.equal(missing._tag, "SuperwhisperVocabularyError");
        yield* fs.makeDirectory(directory, { recursive: true });
        yield* fs.writeFileString(
          filename,
          JSON.stringify({
            vocabulary: [" Scale AI ", "Claude"],
            replacements: [{ private: true }],
          }),
        );
        assert.deepEqual(yield* readSuperwhisperVocabulary(home), {
          terms: ["Scale AI", "Claude"],
        });

        yield* fs.writeFileString(filename, '{"vocabulary":[]}');
        assert.deepEqual(yield* readSuperwhisperVocabulary(home), { terms: [] });

        for (const content of ['{"vocabulary":["good",23]}', "invalid JSON"]) {
          yield* fs.writeFileString(filename, content);
          const error = yield* readSuperwhisperVocabulary(home).pipe(Effect.flip);
          assert.equal(error._tag, "SuperwhisperVocabularyError");
        }
      }),
    ),
  );
});
