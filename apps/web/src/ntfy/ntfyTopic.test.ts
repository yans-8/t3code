import { describe, expect, it } from "vite-plus/test";

import { GENERATED_NTFY_TOPIC_LENGTH, generateNtfyTopic } from "./ntfyTopic";

describe("generateNtfyTopic", () => {
  it("makes a 32-character topic of letters and digits", () => {
    const topic = generateNtfyTopic();
    expect(topic).toHaveLength(GENERATED_NTFY_TOPIC_LENGTH);
    expect(topic).toMatch(/^[A-Za-z0-9]+$/);
    expect(generateNtfyTopic()).not.toBe(topic);
  });

  it("skips bytes that would bias the alphabet", () => {
    let call = 0;
    const topic = generateNtfyTopic((bytes) => {
      call += 1;
      // First fill is all biased bytes, the second all zeros.
      return bytes.fill(call === 1 ? 250 : 0);
    });
    expect(call).toBe(2);
    expect(topic).toBe("A".repeat(GENERATED_NTFY_TOPIC_LENGTH));
  });
});
