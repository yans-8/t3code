import { enabledEnvironmentIds } from "@t3tools/client-runtime/state/connections";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { Effect } from "effect";
import { AsyncResult, AtomRegistry } from "effect/reactivity";
import { Platform } from "react-native";
import { environmentCatalog } from "../connection/catalog";
import {
  reconcileVocabularyCache,
  selectVocabularyHints,
} from "../features/voice-input/voiceVocabulary";
import { appAtomRegistry } from "./atom-registry";
import { mobilePreferencesAtom, saveMobilePreferences } from "./preferences";
import { environmentServerConfigsAtom } from "./server";

function currentVocabulary(registry: AtomRegistry.AtomRegistry) {
  const stored = registry.get(mobilePreferencesAtom);
  if (!AsyncResult.isSuccess(stored)) return null;
  const cached = stored.value.offlineVoiceVocabulary ?? {};
  const catalog = registry.get(environmentCatalog.catalogValueAtom);
  const next = catalog.isReady
    ? reconcileVocabularyCache(
        cached,
        enabledEnvironmentIds(catalog),
        registry.get(environmentServerConfigsAtom),
      )
    : cached;
  return { cached, next };
}

export function readCachedOfflineVocabularyHints(registry: AtomRegistry.AtomRegistry) {
  return selectVocabularyHints(currentVocabulary(registry)?.next ?? {});
}

export async function readOfflineVocabularyHints(registry: AtomRegistry.AtomRegistry) {
  await Effect.runPromise(
    AtomRegistry.getResult(registry, mobilePreferencesAtom).pipe(Effect.orElseSucceed(() => null)),
  );
  return readCachedOfflineVocabularyHints(registry);
}

export function installOfflineVoiceVocabulary() {
  if (Platform.OS !== "ios") return () => {};
  const registry = appAtomRegistry;
  let saving = false;
  let stopped = false;
  const refresh = () => {
    if (saving || stopped) return;
    const state = currentVocabulary(registry);
    if (!state || JSON.stringify(state.cached) === JSON.stringify(state.next)) return;
    saving = true;
    void runAtomCommand(registry, saveMobilePreferences, {
      offlineVoiceVocabulary: state.next,
    }).then((result) => {
      saving = false;
      if (AsyncResult.isSuccess(result)) refresh();
    });
  };
  const unsubscribers = [
    registry.subscribe(mobilePreferencesAtom, refresh),
    registry.subscribe(environmentCatalog.catalogValueAtom, refresh),
    registry.subscribe(environmentServerConfigsAtom, refresh),
  ];
  refresh();
  return () => {
    stopped = true;
    for (const unsubscribe of unsubscribers) unsubscribe();
  };
}
