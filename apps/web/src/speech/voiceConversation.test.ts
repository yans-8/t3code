import { expect, it } from "vite-plus/test";

import { spokenReplyText } from "./voiceConversation";

it("reads a reply's prose without its code blocks or markup", () => {
  const reply = "I fixed **the bug** in `parse`.\n\n```ts\nconst x = 1;\n```\n\n- Tests pass.";
  expect(spokenReplyText(reply, "More in the thread.")).toBe(
    "I fixed the bug in parse. Tests pass.",
  );
});

it("drops an unterminated code block that is still streaming", () => {
  expect(spokenReplyText("Here is the patch:\n```diff\n- old", "More.")).toBe("Here is the patch:");
});

it("cuts a long reply at a sentence and says the rest is on screen", () => {
  const sentence = "This sentence is exactly sixty characters long, give or take. ";
  const spoken = spokenReplyText(sentence.repeat(40), "More in the thread.");
  expect(spoken.length).toBeLessThan(1_300);
  expect(spoken.endsWith("take. More in the thread.")).toBe(true);
});
