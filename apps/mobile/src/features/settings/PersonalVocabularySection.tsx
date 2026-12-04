import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";
import type { VoiceVocabulary } from "@t3tools/contracts";

import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { ListActionRow } from "../../components/ui/ListActionRow";
import type { EnvironmentPresentation } from "../../state/environments";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  addVocabularyTerm,
  previewVocabularyRefresh,
  removeVocabularyTerm,
  vocabularyTerms,
} from "../voice-input/voiceVocabulary";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";

export function PersonalVocabularySection({
  environment,
}: {
  environment: EnvironmentPresentation;
}) {
  const gt = useGT();
  const { environmentId, label } = environment;
  const vocabulary = environment.serverConfig?.settings.voiceVocabulary;
  const canUpdate = useAtomValue(
    serverEnvironment.updateVoiceVocabulary.permissionAtom(environmentId),
  );
  const update = useAtomCommand(serverEnvironment.updateVoiceVocabulary);
  const load = useAtomCommand(serverEnvironment.getSuperwhisperVocabulary);
  const [pending, setPending] = useState<{
    expected: VoiceVocabulary;
    preview: ReturnType<typeof previewVocabularyRefresh>;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [showTerms, setShowTerms] = useState(false);
  const [notice, setNotice] = useState<"failed" | "unchanged" | null>(null);
  if (!vocabulary) return null;

  const terms = vocabularyTerms(vocabulary);
  const disabled = !canUpdate || busy;
  const stale = pending !== null && JSON.stringify(pending.expected) !== JSON.stringify(vocabulary);
  const save = async (expected: VoiceVocabulary, next: VoiceVocabulary) => {
    setBusy(true);
    setNotice(null);
    try {
      const result = await update({ environmentId, input: { expected, vocabulary: next } });
      if (AsyncResult.isSuccess(result)) setPending(null);
      else setNotice("failed");
    } catch {
      setNotice("failed");
    }
    setBusy(false);
  };
  const refresh = async () => {
    setPending(null);
    setNotice(null);
    setBusy(true);
    try {
      const result = await load({ environmentId, input: {} });
      if (AsyncResult.isSuccess(result)) {
        const preview = previewVocabularyRefresh(vocabulary, result.value.terms);
        if (JSON.stringify(preview.next.imported) === JSON.stringify(vocabulary.imported)) {
          setNotice("unchanged");
        } else {
          setPending({ expected: vocabulary, preview });
        }
      } else {
        setNotice("failed");
      }
    } catch {
      setNotice("failed");
    }
    setBusy(false);
  };

  return (
    <SettingsSection
      title={gt("Personal vocabulary on {environment}", { environment: label })}
      footer={gt(
        "Paired iPhones share this list. Apple Dictation uses up to 100 terms, starting with the ones you add here.",
      )}
    >
      <SettingsSwitchRow
        label={gt("Use personal vocabulary")}
        subtitle={gt("Try phrase hints with on-device dictation.")}
        value={vocabulary.enabled}
        disabled={disabled || pending !== null}
        onValueChange={(enabled) => void save(vocabulary, { ...vocabulary, enabled })}
      />
      <ListActionRow
        label={gt("Add term")}
        disabled={disabled || pending !== null}
        onPress={() =>
          Dialog.prompt({
            title: gt("Add vocabulary term"),
            initialValue: "",
            confirmText: gt("Add"),
            onConfirm: (value) => {
              const term = value.trim();
              if (term.length === 0) return;
              if (term.length > 160) {
                Dialog.alert(gt("Use a term under 161 characters"));
                return;
              }
              void save(vocabulary, addVocabularyTerm(vocabulary, term));
            },
          })
        }
      />
      <ListActionRow
        label={showTerms ? gt("Hide terms") : gt("Show terms")}
        detail={String(terms.length)}
        onPress={() => setShowTerms(!showTerms)}
      />
      {showTerms &&
        terms.map((term) => (
          <ListActionRow
            key={term}
            label={term}
            detail={gt("Remove")}
            disabled={disabled || pending !== null}
            onPress={() =>
              Dialog.confirm({
                title: gt("Remove {term}?", { term }),
                confirmText: gt("Remove"),
                destructive: true,
                onConfirm: () => void save(vocabulary, removeVocabularyTerm(vocabulary, term)),
              })
            }
          />
        ))}
      {environment.serverConfig?.environment.capabilities.superwhisperVocabularyImport === true ? (
        <ListActionRow
          label={gt("Refresh from Superwhisper")}
          disabled={disabled}
          onPress={() => void refresh()}
        />
      ) : null}
      {pending ? (
        <>
          <View className="gap-2 px-4 py-3">
            <Text className="font-t3-semibold text-foreground">
              {gt("Review vocabulary changes")}
            </Text>
            {pending.preview.added.length > 0 ? (
              <Text className="text-foreground">
                {gt("Add: {terms}", { terms: pending.preview.added.join(", ") })}
              </Text>
            ) : null}
            {pending.preview.removed.length > 0 ? (
              <Text className="text-foreground">
                {gt("Remove: {terms}", { terms: pending.preview.removed.join(", ") })}
              </Text>
            ) : null}
            {pending.preview.added.length + pending.preview.removed.length === 0 ? (
              <Text className="text-foreground-muted">
                {gt("Your active terms stay the same.")}
              </Text>
            ) : null}
            {stale ? (
              <Text className="text-foreground-muted">
                {gt("Vocabulary changed on another device. Refresh to review the latest list.")}
              </Text>
            ) : null}
          </View>
          <ListActionRow
            label={gt("Apply changes")}
            disabled={disabled || stale}
            onPress={() => void save(pending.expected, pending.preview.next)}
          />
          <ListActionRow label={gt("Cancel")} onPress={() => setPending(null)} />
        </>
      ) : null}
      {notice ? (
        <Text accessibilityLiveRegion="polite" className="px-4 py-3 text-foreground-muted">
          {notice === "failed"
            ? gt("Couldn’t update vocabulary. Check the connection to the Mac and refresh again.")
            : gt("Your Superwhisper vocabulary is up to date.")}
        </Text>
      ) : null}
    </SettingsSection>
  );
}
