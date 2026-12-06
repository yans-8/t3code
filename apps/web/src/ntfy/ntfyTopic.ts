const TOPIC_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
/** 32 characters of 62 is about 190 bits, well past guessing on a public ntfy server. */
export const GENERATED_NTFY_TOPIC_LENGTH = 32;
// The largest multiple of 62 below 256; higher bytes are skipped so every character is equally likely.
const UNBIASED_BYTE_LIMIT = 248;

/** A random ntfy topic of letters and digits, read from `fill` (crypto.getRandomValues). */
export function generateNtfyTopic(
  fill: (bytes: Uint8Array<ArrayBuffer>) => Uint8Array = (bytes) => crypto.getRandomValues(bytes),
): string {
  let topic = "";
  while (topic.length < GENERATED_NTFY_TOPIC_LENGTH) {
    for (const byte of fill(new Uint8Array(GENERATED_NTFY_TOPIC_LENGTH))) {
      if (byte >= UNBIASED_BYTE_LIMIT) continue;
      topic += TOPIC_ALPHABET[byte % TOPIC_ALPHABET.length];
      if (topic.length === GENERATED_NTFY_TOPIC_LENGTH) break;
    }
  }
  return topic;
}
