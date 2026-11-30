// Artwork is bundled from the pinned jdecked/twemoji revision in Third-Party Licenses.
export function twemojiArtwork(emoji: string): string | undefined {
  const artwork: Readonly<
    Record<string, string>
  > = require("../../assets/thread-title-illustrations/twemoji.generated.json");
  const codepoints = Array.from(emoji, (character) => character.codePointAt(0)?.toString(16));
  const key = codepoints.join("-");
  return artwork[key] ?? artwork[codepoints.filter((point) => point !== "fe0f").join("-")];
}
