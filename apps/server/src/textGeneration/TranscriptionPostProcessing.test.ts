import { describe, expect, it } from "vite-plus/test";

import { buildTranscriptionPostProcessingPrompt } from "./TranscriptionPostProcessing.ts";

describe("buildTranscriptionPostProcessingPrompt", () => {
  it("names the correction cue only when the person set one", () => {
    const draft = { text: "Make it 42.", selection: { start: 11, end: 11 } };
    const plain = buildTranscriptionPostProcessingPrompt("Clean.", "sorry 24", draft);
    expect(plain).not.toContain("Correction cue");
    expect(plain.startsWith("Clean.\n\n<transcript>")).toBe(true);
    const cued = buildTranscriptionPostProcessingPrompt("Clean.", "sorry 24", draft, ' so"rry ');
    expect(cued).toContain('Correction cue: "so\\"rry".');
    expect(cued.indexOf("Correction cue")).toBeLessThan(cued.indexOf("<transcript>"));
  });

  it("lists personal vocabulary as spelling hints only when there are terms", () => {
    const draft = { text: "", selection: { start: 0, end: 0 } };
    expect(buildTranscriptionPostProcessingPrompt("Clean.", "open DEA", draft)).not.toContain(
      "Spelling hints",
    );
    const hinted = buildTranscriptionPostProcessingPrompt("Clean.", "open DEA", draft, "", [
      "Dia",
      "Woofus",
    ]);
    expect(hinted).toContain("<spelling_hints>\nDia\nWoofus\n</spelling_hints>");
    expect(hinted.indexOf("Spelling hints")).toBeLessThan(hinted.indexOf("<transcript>"));
  });
});
