import { expect, it } from "vite-plus/test";

import { markdownSpeechText, pickReplyVoice, readingChunks, utteranceChunks } from "./readAloud.ts";

it("splits speech into short sentence-aligned utterances", () => {
  const chunks = utteranceChunks(`${"Short one. ".repeat(30)}${"x".repeat(500)}`);
  expect(chunks.every((chunk) => chunk.length <= 220)).toBe(true);
  expect(chunks[0]?.endsWith("Short one.")).toBe(true);
  expect(chunks.join(" ").replaceAll(" ", "")).toBe(`${"Shortone.".repeat(30)}${"x".repeat(500)}`);
});

it("starts the reading voice with one sentence, then packs sentences up to 300 characters", () => {
  const sentence = "This sentence is exactly sixty characters long, give or take.";
  const text = `${sentence} ${sentence} ${sentence} ${sentence} ${sentence} ${sentence} ${sentence}`;
  const chunks = readingChunks(text);
  expect(chunks[0]).toBe(sentence);
  expect(chunks.slice(1).map((chunk) => chunk.length)).toEqual([
    sentence.length * 4 + 3,
    sentence.length * 2 + 1,
  ]);
  expect(chunks.join(" ")).toBe(text);
});

it("splits a long run without punctuation at a word boundary", () => {
  const words = "word ".repeat(150).trim();
  const chunks = readingChunks(`Hi. ${words}`);
  expect(chunks[0]).toBe("Hi.");
  expect(chunks.slice(1).every((chunk) => chunk.length <= 300 && !chunk.startsWith("ord"))).toBe(
    true,
  );
  expect(chunks.slice(1).join(" ")).toBe(words);
});

const voices = [
  { name: "Albert", lang: "en-US" },
  { name: "Fred", lang: "en-US" },
  { name: "Eddy (English (US))", lang: "en-US" },
  { name: "Samantha", lang: "en-US" },
  { name: "Daniel", lang: "en-GB" },
  { name: "Thomas", lang: "fr-FR" },
];

it("never reads replies with a novelty voice when a natural one is installed", () => {
  expect(pickReplyVoice(voices, "", "en-US")?.name).toBe("Samantha");
});

it("prefers a downloaded Premium voice, then the chosen voice when it is installed", () => {
  const withPremium = [...voices, { name: "Zoe (Premium)", lang: "en-US" }];
  expect(pickReplyVoice(withPremium, "", "en-US")?.name).toBe("Zoe (Premium)");
  expect(pickReplyVoice(withPremium, "Daniel", "en-US")?.name).toBe("Daniel");
  expect(pickReplyVoice(withPremium, "Missing voice", "en-US")?.name).toBe("Zoe (Premium)");
});

it("reads Markdown as prose for speech", () => {
  const reply =
    "## Done\n\nI fixed **the bug** in `parse` ([PR](https://x.y/1)).\n\n```ts\nconst x = 1;\n```\n\n- Tests pass.\n| A | B |\n|---|---|\n| 1 | 2 |";
  expect(markdownSpeechText(reply)).toBe("Done I fixed the bug in parse (PR). Tests pass. A B 1 2");
});

it("drops an unterminated code block that is still streaming from speech", () => {
  expect(markdownSpeechText("Here is the patch:\n```diff\n- old")).toBe("Here is the patch:");
});
