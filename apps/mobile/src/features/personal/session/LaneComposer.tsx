import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { settlePromise, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useGT, useMessages } from "gt-react-native";
import { type RefObject, useEffectEvent, useState } from "react";
import { type TextInputInstance, View } from "react-native";

import { AppTextInput } from "../../../components/ui/AppText";
import * as Dialog from "../../../components/ui/Dialog";
import { IconButton } from "../../../components/ui/IconButton";
import { scopedThreadKey } from "../../../lib/scopedEntities";
import {
  getComposerDraftSnapshot,
  setComposerDraftText,
  useComposerDraft,
} from "../../../state/use-composer-drafts";
import {
  ComposerDictationCancelAction,
  ComposerDictationError,
  ComposerDictationPrimaryAction,
  ComposerDictationStartAction,
  ComposerDictationStatus,
  ComposerDictationToolbar,
} from "../../voice-input/ComposerDictationControl";
import { useVoiceInputController } from "../../voice-input/useVoiceInputController";
import { resolveVoiceComposerPresentation } from "../../voice-input/voiceInputPresentation";
import { PERSONAL_SHELL } from "../personal-shell";

/**
 * A lane's reply box: persisted drafts per lane, voice dictation (tap or hold-to-send), and
 * a Stop/Interrupt button while the lane's turn is running.
 */
export function LaneComposer({
  threadRef,
  send,
  placeholder,
  working,
  onStop,
  onFocusChange,
  inputRef,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly send: ((text: string) => Promise<void>) | null;
  readonly placeholder: string;
  readonly working?: boolean;
  readonly onStop?: () => void;
  readonly onFocusChange?: (focused: boolean) => void;
  readonly inputRef?: RefObject<TextInputInstance | null>;
}) {
  const gt = useGT();
  const m = useMessages();
  const draftKey = scopedThreadKey(threadRef.environmentId, threadRef.threadId);
  const draft = useComposerDraft(draftKey);
  const text = draft.text;
  const trimmed = text.trim();
  const [sending, setSending] = useState(false);
  const [heldVoice, setHeldVoice] = useState(false);
  const [selection, setSelection] = useState({ start: text.length, end: text.length });

  const submitText = useEffectEvent(async (payload: string) => {
    const sendFn = send;
    const clean = payload.trim();
    if (sendFn === null || clean.length === 0) return;
    setSending(true);
    setComposerDraftText(draftKey, "");
    const sent = await settlePromise(() => sendFn(clean));
    setSending(false);
    if (AsyncResult.isFailure(sent)) {
      // Restore failed text only if the user has not already started typing something new.
      if (getComposerDraftSnapshot(draftKey).text.length === 0) {
        setComposerDraftText(draftKey, clean);
      }
      Dialog.alert(
        gt("Could not send"),
        errorDisplayMessage(squashAtomCommandFailure(sent), m) ??
          gt("The message could not be queued."),
      );
    }
  });

  const voiceInput = useVoiceInputController({
    ownerKey: draftKey,
    label: placeholder,
    readDraftMessage: () => getComposerDraftSnapshot(draftKey).text,
    selection,
    disabled: send === null || sending,
    onChangeDraftMessage: (next) => setComposerDraftText(draftKey, next),
    onChangeSelection: setSelection,
  });

  const voicePresentation = resolveVoiceComposerPresentation(
    voiceInput.state,
    voiceInput.elapsedSeconds,
    m,
  );
  const dictationActive = voicePresentation.statusKind === "active";
  const canFinishVoice =
    dictationActive && voicePresentation.confirmationEnabled && send !== null && !sending;

  const finishAndSendVoice = async () => {
    const committed = await voiceInput.finishForSend();
    if (committed !== null && committed.trim().length > 0) {
      await submitText(committed);
    }
  };

  const showStop =
    working === true && onStop !== undefined && trimmed.length === 0 && !dictationActive;

  return (
    <View className="border-t border-border bg-screen">
      <ComposerDictationError
        error={voicePresentation.statusKind === "error" ? voicePresentation.statusLabel : null}
        onDismiss={voiceInput.cancel}
      />
      {dictationActive ? (
        <View className="px-2 py-2">
          <ComposerDictationToolbar showsDictation visible>
            <View className="h-[44px] flex-row items-center gap-1">
              <ComposerDictationCancelAction
                presentation={voicePresentation}
                onCancel={voiceInput.cancel}
              />
              <ComposerDictationStatus
                audioLevels={voiceInput.audioLevels}
                elapsedSeconds={voiceInput.elapsedSeconds}
                phase={voiceInput.state.phase}
                presentation={voicePresentation}
              />
              <View className="shrink-0 flex-row items-center">
                <ComposerDictationPrimaryAction
                  state={voiceInput.state}
                  presentation={voicePresentation}
                  isAvailable={voiceInput.isAvailable}
                  disabled={send === null || sending}
                  onStart={voiceInput.start}
                  onConfirm={voiceInput.stop}
                  keepAsDraft={PERSONAL_SHELL}
                  onCancel={voiceInput.cancel}
                />
                {canFinishVoice ? (
                  <IconButton
                    icon="arrow.up"
                    variant="primary"
                    accessibilityLabel={gt("Send dictation")}
                    onPress={() => {
                      void finishAndSendVoice();
                    }}
                  />
                ) : null}
              </View>
            </View>
          </ComposerDictationToolbar>
        </View>
      ) : (
        <View className="flex-row items-end gap-1.5 px-3 py-2">
          <AppTextInput
            ref={inputRef}
            className="max-h-40 min-h-11 flex-1 py-2.5"
            value={text}
            onChangeText={(next) => setComposerDraftText(draftKey, next)}
            onSelectionChange={(event) => setSelection(event.nativeEvent.selection)}
            onFocus={() => onFocusChange?.(true)}
            onBlur={() => onFocusChange?.(false)}
            placeholder={send === null ? gt("This connection cannot send") : placeholder}
            editable={send !== null && !voiceInput.freezesEditor}
            multiline
            accessibilityLabel={placeholder}
          />
          <ComposerDictationStartAction
            state={voiceInput.state}
            isAvailable={voiceInput.isAvailable}
            disabled={(send === null || sending) && !heldVoice}
            onStart={voiceInput.start}
            onCancel={voiceInput.cancel}
            onTouchRecordingStart={
              PERSONAL_SHELL
                ? () => {
                    setHeldVoice(true);
                    voiceInput.start();
                  }
                : undefined
            }
            onTapRelease={() => setHeldVoice(false)}
            onHoldRelease={() => {
              setHeldVoice(false);
              void finishAndSendVoice();
            }}
            onHoldCancel={() => {
              setHeldVoice(false);
              voiceInput.cancel();
            }}
          />
          {showStop ? (
            <IconButton
              icon="stop.fill"
              variant="danger"
              accessibilityLabel={gt("Stop agent")}
              onPress={onStop}
            />
          ) : (
            <IconButton
              icon="arrow.up"
              variant="primary"
              accessibilityLabel={gt("Send")}
              disabled={send === null || trimmed.length === 0 || sending}
              onPress={() => {
                void submitText(trimmed);
              }}
            />
          )}
        </View>
      )}
    </View>
  );
}
