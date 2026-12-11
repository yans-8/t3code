import * as NodeOS from "node:os";
import {
  SuperwhisperVocabularyError,
  type VoiceVocabulary,
  VoiceVocabularyTerms,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

const decodeVocabulary = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Struct({ vocabulary: VoiceVocabularyTerms })),
);

export const readSuperwhisperVocabulary = Effect.fn("voiceVocabulary.readSuperwhisper")(function* (
  homeDirectory: string = NodeOS.homedir(),
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const settingsPath = path.join(
    homeDirectory,
    "Documents",
    "superwhisper",
    "settings",
    "settings.json",
  );
  const content = yield* fileSystem.readFileString(settingsPath).pipe(
    Effect.mapError(
      (cause) =>
        new SuperwhisperVocabularyError({
          cause,
          message:
            "Could not read Superwhisper settings on this host. Check that Superwhisper is installed and its settings are available.",
        }),
    ),
  );
  const { vocabulary } = yield* decodeVocabulary(content).pipe(
    Effect.mapError(
      (cause) =>
        new SuperwhisperVocabularyError({
          cause,
          message: "The Superwhisper vocabulary could not be read.",
        }),
    ),
  );
  return { terms: vocabulary };
});

const termKey = (term: string) => term.trim().normalize("NFC").toLowerCase();

/** The confirmed terms a client would hint with: manual first, then imported minus removed. */
export function activeVoiceVocabularyTerms(vocabulary: VoiceVocabulary): ReadonlyArray<string> {
  if (!vocabulary.enabled) return [];
  const excluded = new Set(vocabulary.excluded.map(termKey));
  const terms = new Map<string, string>();
  for (const term of [...vocabulary.manual, ...vocabulary.imported]) {
    const key = termKey(term);
    if (key && !excluded.has(key) && !terms.has(key)) terms.set(key, term.trim());
  }
  return [...terms.values()];
}
