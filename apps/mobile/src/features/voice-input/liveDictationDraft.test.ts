import { describe, expect, it } from "vite-plus/test";
import { LiveDictationDraft } from "./liveDictationDraft";

describe("live dictation", () => {
  it("removes only the dictated text on cancel when typing in the original draft", () => {
    const editor = new LiveDictationDraft("Please", { start: 6, end: 6 });
    editor.receive("call John");
    expect(editor.text).toBe("Please call John");
    editor.edit("Kindly call John");
    editor.receive("call John tomorrow");
    expect(editor.text).toBe("Kindly call John tomorrow");
    expect(editor.withoutSpeech().text).toBe("Kindly");
  });

  it("keeps a corrected word and never lets revised speech reinsert it", () => {
    const editor = new LiveDictationDraft("", { start: 0, end: 0 });
    editor.receive("ask John today");
    editor.edit("ask Joan today");
    expect(editor.withoutSpeech().text).toBe("Joan");
    editor.receive("ask John today after lunch");
    expect(editor.text).toContain("Joan");
    expect(editor.text).toContain("after lunch");
    expect(editor.text).not.toContain("John");
    expect(editor.withoutSpeech().text).toBe("Joan");
  });

  it("keeps a word whose letter was deleted and removes the untouched words", () => {
    const editor = new LiveDictationDraft("", { start: 0, end: 0 });
    editor.receive("call Annna today");
    editor.edit("call Anna today");
    expect(editor.withoutSpeech().text).toBe("Anna");
  });

  it("does not bring back a phrase the user deleted", () => {
    const editor = new LiveDictationDraft("", { start: 0, end: 0 });
    editor.receive("call the dog");
    editor.edit("call");
    editor.receive("call the dog tomorrow");
    expect(editor.text).toBe("call tomorrow");
    expect(editor.withoutSpeech().text).toBe("");
  });

  it("rebases a native edit made just before a new partial renders", () => {
    const editor = new LiveDictationDraft("Reply:", { start: 6, end: 6 });
    editor.receive("good");
    const previous = editor.text;
    editor.receive("good morning");
    editor.edit("Answer: good", previous);
    expect(editor.text).toBe("Answer: good morning");
    expect(editor.withoutSpeech().text).toBe("Answer:");
  });

  it("keeps typing at a new caret and does not repeat earlier speech", () => {
    const editor = new LiveDictationDraft("before after", { start: 12, end: 12 });
    editor.receive("one");
    editor.select({ start: 6, end: 6 });
    editor.receive("one two");
    expect(editor.text).toBe("before two after one");
    expect(editor.withoutSpeech().text).toBe("before after");
  });
});
