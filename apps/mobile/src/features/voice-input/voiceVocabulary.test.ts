import { describe, expect, it } from "vite-plus/test";
import type { VoiceVocabulary } from "@t3tools/contracts";
import {
  addVocabularyTerm,
  previewVocabularyRefresh,
  reconcileVocabularyCache,
  selectVocabularyHints,
  removeVocabularyTerm,
  vocabularyHints,
  vocabularyTerms,
} from "./voiceVocabulary";

const saved: VoiceVocabulary = {
  enabled: true,
  manual: ["Scale AI", "Claude"],
  imported: ["Claude", "Superwhisper", "Old name"],
  excluded: [],
};

describe("personal vocabulary", () => {
  it("previews removals without changing saved terms and keeps manually added overlaps", () => {
    const { next, added, removed } = previewVocabularyRefresh(saved, [" CLAUDE ", "New name"]);
    expect(added).toEqual(["New name"]);
    expect(removed).toEqual(["Superwhisper", "Old name"]);
    expect(vocabularyTerms(saved)).toEqual(["Scale AI", "Claude", "Superwhisper", "Old name"]);
    expect(vocabularyTerms(next)).toEqual(["Scale AI", "Claude", "New name"]);
  });

  it("shows an empty Superwhisper list as a preview of imported removals", () => {
    const { next, removed } = previewVocabularyRefresh(saved, []);
    expect(removed).toEqual(["Superwhisper", "Old name"]);
    expect(vocabularyTerms(next)).toEqual(["Scale AI", "Claude"]);
  });

  it("remembers terms removed in T3 across refreshes and allows adding them back", () => {
    const excluded = removeVocabularyTerm(saved, "Superwhisper");
    const { next } = previewVocabularyRefresh(excluded, ["Superwhisper"]);
    expect(vocabularyTerms(next)).toEqual(["Scale AI", "Claude"]);
    expect(vocabularyTerms(addVocabularyTerm(next, "Superwhisper"))).toEqual([
      "Scale AI",
      "Claude",
      "Superwhisper",
    ]);
  });

  it("keeps every active hint, newest imports included, with manual terms first", () => {
    const vocabulary = {
      ...saved,
      imported: Array.from({ length: 130 }, (_, index) => `Term ${index}`),
    };
    expect(vocabularyHints(vocabulary)).toHaveLength(132);
    expect(vocabularyHints(vocabulary).at(-1)).toBe("Term 129");
    expect(vocabularyHints(vocabulary).slice(0, 2)).toEqual(saved.manual);
    expect(vocabularyHints({ ...vocabulary, enabled: false })).toEqual([]);
  });
});

it("restores confirmed hints after an offline restart and replaces them when the host returns", () => {
  const online = new Map([["mac", { settings: { voiceVocabulary: saved } }]]);
  const initial = reconcileVocabularyCache({}, ["mac"], online);
  const restored: typeof initial = JSON.parse(JSON.stringify(initial));
  expect(selectVocabularyHints(reconcileVocabularyCache(restored, ["mac"], new Map()))).toEqual(
    vocabularyTerms(saved),
  );
  const changed = { ...saved, imported: [], manual: ["New term"] };
  const reconnected = reconcileVocabularyCache(
    restored,
    ["mac"],
    new Map([["mac", { settings: { voiceVocabulary: changed } }]]),
  );
  expect(selectVocabularyHints(reconnected)).toEqual(["New term"]);
  expect(reconcileVocabularyCache(reconnected, [], new Map())).toEqual({});
  expect(
    reconcileVocabularyCache(
      reconnected,
      ["mac"],
      new Map([["mac", { settings: { voiceVocabulary: { ...changed, enabled: false } } }]]),
    ),
  ).toEqual({});
});
