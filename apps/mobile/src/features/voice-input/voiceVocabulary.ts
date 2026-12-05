import type { VoiceVocabulary } from "@t3tools/contracts";

function termKey(term: string): string {
  return term.trim().normalize("NFC").toLowerCase();
}

function uniqueTerms(terms: readonly string[]): readonly string[] {
  const entries = new Map<string, string>();
  for (const term of terms) {
    const key = termKey(term);
    if (key && !entries.has(key)) entries.set(key, term.trim());
  }
  return [...entries.values()];
}

export function vocabularyTerms(vocabulary: VoiceVocabulary): readonly string[] {
  const excluded = new Set(vocabulary.excluded.map(termKey));
  return uniqueTerms([
    ...vocabulary.manual,
    ...vocabulary.imported.filter((term) => !excluded.has(termKey(term))),
  ]);
}

export function vocabularyHints(vocabulary: VoiceVocabulary): readonly string[] {
  // Every confirmed term: Superwhisper appends new names, so a cap drops the newest (Dia, Terra).
  return vocabulary.enabled ? vocabularyTerms(vocabulary) : [];
}

export function addVocabularyTerm(vocabulary: VoiceVocabulary, term: string): VoiceVocabulary {
  return {
    ...vocabulary,
    manual: uniqueTerms([...vocabulary.manual, term]),
    excluded: vocabulary.excluded.filter((value) => termKey(value) !== termKey(term)),
  };
}

export function removeVocabularyTerm(vocabulary: VoiceVocabulary, term: string): VoiceVocabulary {
  const key = termKey(term);
  const imported = vocabulary.imported.some((value) => termKey(value) === key);
  return {
    ...vocabulary,
    manual: vocabulary.manual.filter((value) => termKey(value) !== key),
    excluded: imported ? uniqueTerms([...vocabulary.excluded, term]) : vocabulary.excluded,
  };
}

export function previewVocabularyRefresh(vocabulary: VoiceVocabulary, terms: readonly string[]) {
  const incoming = new Map(uniqueTerms(terms).map((term) => [termKey(term), term]));
  const currentKeys = new Set(vocabulary.imported.map(termKey));
  const imported = [
    ...vocabulary.imported.flatMap((term) => {
      const replacement = incoming.get(termKey(term));
      return replacement === undefined ? [] : [replacement];
    }),
    ...[...incoming].filter(([key]) => !currentKeys.has(key)).map(([, term]) => term),
  ];
  const next = { ...vocabulary, imported };
  const previous = vocabularyTerms(vocabulary);
  const updated = vocabularyTerms(next);
  const previousKeys = new Set(previous.map(termKey));
  const updatedKeys = new Set(updated.map(termKey));
  return {
    next,
    added: updated.filter((term) => !previousKeys.has(termKey(term))),
    removed: previous.filter((term) => !updatedKeys.has(termKey(term))),
  };
}

export function reconcileVocabularyCache(
  cached: Readonly<Record<string, readonly string[]>>,
  enabledIds: Iterable<string>,
  configs: ReadonlyMap<
    string,
    { readonly settings: { readonly voiceVocabulary?: VoiceVocabulary } }
  >,
): Readonly<Record<string, readonly string[]>> {
  const next = new Map<string, readonly string[]>();
  for (const id of [...enabledIds].sort()) {
    const config = configs.get(id);
    const vocabulary = config?.settings.voiceVocabulary;
    if (vocabulary?.enabled) next.set(id, vocabularyHints(vocabulary));
    else if (!config && Object.hasOwn(cached, id)) next.set(id, cached[id]!);
  }
  return Object.fromEntries(next);
}

export function selectVocabularyHints(cache: Readonly<Record<string, readonly string[]>>) {
  const id = Object.keys(cache).sort((left, right) => left.localeCompare(right))[0];
  return id === undefined ? [] : (cache[id] ?? []);
}
