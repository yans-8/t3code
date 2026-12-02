import { twemojiAssets } from "../../assets/thread-title-illustrations/twemojiAssets.generated";

// Artwork is bundled from the pinned jdecked/twemoji revision in Third-Party Licenses.
// Returns a Metro asset id so expo-image decodes and caches it natively, off the JS thread.
export function twemojiArtwork(emoji: string): number | undefined {
  const codepoints = Array.from(emoji, (character) => character.codePointAt(0)?.toString(16));
  const key = codepoints.join("-");
  const load =
    twemojiAssets[key] ?? twemojiAssets[codepoints.filter((point) => point !== "fe0f").join("-")];
  return load?.();
}
