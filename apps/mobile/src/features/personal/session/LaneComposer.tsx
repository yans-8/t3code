import { usePreventRemove } from "@react-navigation/native";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { settlePromise, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useGT, useMessages } from "gt-react-native";
import { type RefObject, useEffect, useEffectEvent, useRef, useState } from "react";
import { type TextInputInstance, View, Platform } from "react-native";
import { useSharedValue } from "react-native-reanimated";

import { ComposerActionButton, ComposerRunStatus } from "../../../components/ComposerToolbar";
import { AppText as Text, AppTextInput } from "../../../components/ui/AppText";
import * as Dialog from "../../../components/ui/Dialog";
import { IconButton } from "../../../components/ui/IconButton";
import { scopedThreadKey } from "../../../lib/scopedEntities";
import {
  getComposerDraftSnapshot,
  setComposerDraftText,
  submitComposerDraftText,
  useComposerDraft,
} from "../../../state/use-composer-drafts";
import {
  CompactVoiceWaveform,
  ComposerDictationCancelAction,
  ComposerDictationError,
  ComposerDictationHoldHints,
  ComposerDictationPrimaryAction,
  ComposerDictationStartAction,
  ComposerDictationStatus,
  ComposerDictationToolbar,
  DictationElapsedTime,
} from "../../voice-input/ComposerDictationControl";
import { useColdDraftFocus } from "../../threads/personal/useColdDraftFocus";
import { RecoveredDictation } from "../../voice-input/RecoveredDictation";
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
  destination,
  working,
  onStop,
  inputRef,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly send: ((text: string) => Promise<void>) | null;
  readonly destination: string;
  readonly placeholder: string;
  readonly working?: boolean;
  readonly onStop?: () => void;
  readonly inputRef?: RefObject<TextInputInstance | null>;
}) {
  const gt = useGT();
  const m = useMessages();
  const draftKey = scopedThreadKey(threadRef.environmentId, threadRef.threadId);
  const draft = useComposerDraft(draftKey);
  const text = draft.text;
  const trimmed = text.trim();
  const [sending, setSending] = useState(false);
  const [touchingVoice, setTouchingVoice] = useState(false);
  const [heldVoice, setHeldVoice] = useState(false);
  // A microphone-originated swipe is a dictation gesture, never a native screen dismissal.
  usePreventRemove(PERSONAL_SHELL && (touchingVoice || heldVoice), () => undefined);
  const [holdCancelArmed, setHoldCancelArmed] = useState(false);
  const [voiceHoldStartedAsPrimary, setVoiceHoldStartedAsPrimary] = useState(false);
  const holdTranslationX = useSharedValue(0);
  const [selection, setSelection] = useState({ start: text.length, end: text.length });

  const submitText = useEffectEvent(async (payload: string, forDraftKey = draftKey) => {
    const sendFn = send;
    const clean = payload.trim();
    if (forDraftKey !== draftKey || sendFn === null || clean.length === 0) return false;
    setSending(true);
    const sent = await settlePromise(() => submitComposerDraftText(draftKey, clean, sendFn));
    setSending(false);
    if (AsyncResult.isFailure(sent)) {
      Dialog.alert(
        gt`Could not send`,
        errorDisplayMessage(squashAtomCommandFailure(sent), m) ??
          gt`The message could not be queued.`,
      );
    }
    return true;
  });

  const voiceInput = useVoiceInputController({
    ownerKey: draftKey,
    prewarmOnFocus: PERSONAL_SHELL,
    label: destination,
    readDraftMessage: () => getComposerDraftSnapshot(draftKey).text,
    selection,
    disabled: send === null || sending,
    onChangeDraftMessage: (next) => setComposerDraftText(draftKey, next),
    onEditDraftMessage: (next) => setComposerDraftText(draftKey, next),
    onChangeSelection: setSelection,
  });

  const [editorFocused, setEditorFocused] = useState(false);
  useColdDraftFocus({
    key: draftKey,
    enabled: PERSONAL_SHELL && !!inputRef && send !== null,
    focused: editorFocused,
    text,
    selection,
    restore: (range) => {
      inputRef?.current?.focus();
      inputRef?.current?.setSelection(range.start, range.end);
      setSelection(range);
    },
  });
  const voicePhase = voiceInput.state.phase;
  const prevDraftKeyRef = useRef(draftKey);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears held-voice state when dictation ends, errors, or switches lane
  useEffect(() => {
    const draftChanged = prevDraftKeyRef.current !== draftKey;
    prevDraftKeyRef.current = draftKey;
    if (draftChanged || voicePhase === "idle" || voicePhase === "error") {
      setTouchingVoice(false);
      setHeldVoice(false);
      setHoldCancelArmed(false);
      setVoiceHoldStartedAsPrimary(false);
      holdTranslationX.set(0);
    }
  }, [draftKey, voicePhase, holdTranslationX]);

  const voicePresentation = resolveVoiceComposerPresentation(
    voiceInput.state,
    voiceInput.elapsedSeconds,
    m,
  );
  const dictationActive = voicePresentation.statusKind === "active";
  const showDictationBar = dictationActive && !touchingVoice && !heldVoice;
  const liveDictation = voiceInput.liveDraft;
  const canFinishVoice =
    dictationActive && voicePresentation.confirmationEnabled && send !== null && !sending;

  const finishAndSendVoice = async () => {
    const draft = await voiceInput.finishForSend();
    if (draft === null) return;
    if (
      getComposerDraftSnapshot(draftKey).text !== draft.previousText ||
      !(await submitText(draft.text, draftKey))
    ) {
      draft.restore();
    }
  };

  const showStop =
    !PERSONAL_SHELL &&
    working === true &&
    onStop !== undefined &&
    trimmed.length === 0 &&
    !dictationActive;
  const baseVoicePrimary =
    PERSONAL_SHELL && voiceInput.isAvailable && trimmed.length === 0 && !sending;
  const voicePrimary = touchingVoice || heldVoice ? voiceHoldStartedAsPrimary : baseVoicePrimary;
  const showInlineStop =
    PERSONAL_SHELL && working === true && onStop !== undefined && !dictationActive && send !== null;
  const destinationLabel = working
    ? gt`Queue for ${{ destination }}`
    : gt`Reply to ${{ destination }}`;

  return (
    <View className="border-t border-border bg-screen">
      {(text.length > 0 || voiceInput.isBusy || showInlineStop) && (
        <Text
          className="px-3 pt-1 text-xs text-foreground-muted"
          numberOfLines={1}
          accessibilityLabel={
            text.length === 0 && !voiceInput.isBusy ? gt`Working…` : destinationLabel
          }
        >
          {text.length === 0 && !voiceInput.isBusy ? gt`Working…` : destinationLabel}
        </Text>
      )}
      {!voiceInput.isBusy && (
        <RecoveredDictation
          words={voiceInput.recovered}
          destination={destination}
          onInsert={voiceInput.insertRecovered}
          onDiscard={voiceInput.discardRecovered}
        />
      )}
      {PERSONAL_SHELL && working && !showInlineStop ? (
        <View className="px-3">
          <ComposerRunStatus status="working" onAction={onStop} disabled={send === null} />
        </View>
      ) : null}
      {heldVoice && dictationActive ? (
        <View className="flex-row items-center gap-3 border-b border-border bg-panel px-4 py-2">
          {voiceInput.state.phase === "recording" ? (
            <View
              accessible
              accessibilityLabel={voicePresentation.statusLabel ?? undefined}
              className="shrink-0 flex-row items-center gap-1.5"
            >
              <View className="size-2 rounded-full bg-danger-foreground" />
              <DictationElapsedTime
                className="text-danger-foreground"
                seconds={voiceInput.elapsedSeconds}
              />
              <CompactVoiceWaveform audioLevels={voiceInput.audioLevels} />
            </View>
          ) : voiceInput.state.phase === "preparing" && !holdCancelArmed ? (
            <Text className="min-w-0 shrink text-sm text-foreground-muted" numberOfLines={1}>
              {gt`Preparing voice input`}
            </Text>
          ) : null}
          <ComposerDictationHoldHints
            cancelArmed={holdCancelArmed}
            translationX={holdTranslationX}
          />
        </View>
      ) : null}
      <ComposerDictationError
        error={voicePresentation.statusKind === "error" ? voicePresentation.statusLabel : null}
        onDismiss={voiceInput.cancel}
      />
      {showDictationBar ? (
        <View className="px-2 py-2">
          <ComposerDictationToolbar showsDictation visible>
            <View className="h-[44px] flex-row items-center gap-1">
              <ComposerDictationCancelAction
                presentation={voicePresentation}
                onCancel={() => {
                  voiceInput.cancel();
                }}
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
                  onStart={PERSONAL_SHELL ? voiceInput.startLive : voiceInput.start}
                  onConfirm={voiceInput.stop}
                  keepAsDraft={PERSONAL_SHELL}
                  onCancel={voiceInput.cancel}
                />
                {canFinishVoice ? (
                  <IconButton
                    icon="arrow.up"
                    variant="primary"
                    accessibilityLabel={gt`Send dictation`}
                    onPress={() => {
                      void finishAndSendVoice();
                    }}
                  />
                ) : null}
              </View>
            </View>
          </ComposerDictationToolbar>
        </View>
      ) : null}
      {(!showDictationBar || liveDictation) &&
        (send === null && text.length === 0 && !voiceInput.isBusy ? (
          <Text textRole="footnote" className="px-4 py-2 text-foreground-muted">
            {gt`This connection cannot send`}
          </Text>
        ) : (
          <View className="flex-row items-end gap-1.5 px-3 py-2">
            <AppTextInput
              ref={inputRef}
              className="max-h-40 min-h-11 flex-1 py-2.5"
              value={liveDictation?.text ?? text}
              selection={liveDictation?.selection}
              onChangeText={(next) => {
                if (!voiceInput.editLiveText(next, liveDictation?.text))
                  setComposerDraftText(draftKey, next);
              }}
              onSelectionChange={({ nativeEvent: { selection } }) => {
                if (!voiceInput.selectLiveText(selection)) setSelection(selection);
              }}
              onFocus={() => setEditorFocused(true)}
              onBlur={() => setEditorFocused(false)}
              placeholder={send === null ? gt`This connection cannot send` : placeholder}
              editable={send !== null && (!voiceInput.freezesEditor || liveDictation !== null)}
              multiline
              accessibilityLabel={placeholder}
            />
            {!liveDictation && (
              <ComposerDictationStartAction
                strongStartHaptic={PERSONAL_SHELL && Platform.OS === "ios"}
                variant={voicePrimary ? "primary" : "plain"}
                prominent={voicePrimary}
                active={touchingVoice || heldVoice}
                cancelArmed={holdCancelArmed}
                state={voiceInput.state}
                isAvailable={voiceInput.isAvailable}
                disabled={(send === null || sending) && !heldVoice && !touchingVoice}
                onStart={PERSONAL_SHELL ? voiceInput.startLive : voiceInput.start}
                onCancel={voiceInput.cancel}
                holdTranslationX={holdTranslationX}
                onTouchRecordingStart={
                  PERSONAL_SHELL
                    ? (touchAt) => {
                        setVoiceHoldStartedAsPrimary(baseVoicePrimary);
                        setTouchingVoice(true);
                        setHoldCancelArmed(false);
                        voiceInput.start(touchAt);
                      }
                    : undefined
                }
                onHoldActive={() => setHeldVoice(true)}
                onTapRelease={() => {
                  voiceInput.enableLiveEditing();
                  setTouchingVoice(false);
                  setHeldVoice(false);
                  setHoldCancelArmed(false);
                  setVoiceHoldStartedAsPrimary(false);
                }}
                onHoldCancelArmed={() => setHoldCancelArmed(true)}
                onHoldCancelDisarmed={() => setHoldCancelArmed(false)}
                onHoldLock={() => {
                  voiceInput.enableLiveEditing();
                  setTouchingVoice(false);
                  setHeldVoice(false);
                  setHoldCancelArmed(false);
                  setVoiceHoldStartedAsPrimary(false);
                }}
                onHoldRelease={() => {
                  setTouchingVoice(false);
                  setHeldVoice(false);
                  setHoldCancelArmed(false);
                  setVoiceHoldStartedAsPrimary(false);
                  void finishAndSendVoice();
                }}
                onHoldCancel={() => {
                  setTouchingVoice(false);
                  setHeldVoice(false);
                  setHoldCancelArmed(false);
                  setVoiceHoldStartedAsPrimary(false);
                  voiceInput.cancel();
                }}
              />
            )}
            {showInlineStop ? (
              <IconButton icon="stop.fill" accessibilityLabel={gt`Stop run`} onPress={onStop} />
            ) : null}
            {showStop ? (
              <IconButton
                icon="stop.fill"
                variant="danger"
                accessibilityLabel={gt`Stop agent`}
                onPress={onStop}
              />
            ) : voicePrimary || liveDictation ? null : (
              <ComposerActionButton
                icon={working && PERSONAL_SHELL ? "list.number" : "arrow.up"}
                accessibilityLabel={working && PERSONAL_SHELL ? destinationLabel : gt`Send`}
                disabled={send === null || trimmed.length === 0 || sending}
                onPress={() => {
                  void submitText(trimmed);
                }}
              />
            )}
          </View>
        ))}
    </View>
  );
}
