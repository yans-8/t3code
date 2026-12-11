import { useFocusEffect } from "@react-navigation/native";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  voiceInputBlocksSubmission,
  type VoiceInputState,
} from "@t3tools/client-runtime/voice-input";

import { acknowledgeHaptic } from "../../lib/appHapticAcknowledgment";
import type { ComposerEditorSelection } from "../../components/ComposerEditor";
import {
  consumeRecoveredWords,
  recoveredDictation,
  recoveryKey,
  saveInterruptedWords,
} from "./interruptedWords";
import { subscribeDeviceMark } from "../threads/personal/deviceMarks";
import { cleanUpDictation, dictationCleanupEnabled } from "./dictationCleanup";
import { locateDictation } from "./dictationSpan";
import { useGlobalVoiceInput } from "./VoiceInputProvider";
import { LiveDictationDraft } from "./liveDictationDraft";
import { createVoiceInputTarget } from "./voiceInputSession";

const IDLE_STATE: VoiceInputState = { phase: "idle", error: null, errorAction: null };

export type VoiceSendDraft = {
  readonly text: string;
  readonly previousText: string;
  readonly restore: () => void;
};

export function useVoiceInputController(input: {
  readonly ownerKey: string | null;
  readonly label: string;
  readonly readDraftMessage: () => string | null;
  readonly selection: ComposerEditorSelection;
  readonly disabled?: boolean;
  readonly hidden?: boolean;
  readonly prewarmOnFocus?: boolean;
  readonly onChangeDraftMessage: (value: string) => void;
  readonly onEditDraftMessage?: (value: string) => void;
  readonly onChangeSelection: (selection: ComposerEditorSelection) => void;
}) {
  const global = useGlobalVoiceInput();
  const { session } = global;
  const latestInput = useRef(input);
  // oxlint-disable-next-line react/refs -- Transcription finishes asynchronously and must reach the composer's current selection setter, not the one captured at start.
  latestInput.current = input;
  const mounted = useRef(true);
  const recordingRef = useRef<{
    readonly input: typeof input;
    transcript: string;
    editor: LiveDictationDraft | null;
  } | null>(null);
  const [liveDraft, setLiveDraft] = useState<{
    readonly owner: string;
    readonly text: string;
    readonly selection: ComposerEditorSelection;
  } | null>(null);
  const publishLiveEditor = useCallback(() => {
    const recording = recordingRef.current;
    const editor = recording?.editor;
    if (!recording?.input.ownerKey || !editor) return;
    setLiveDraft({
      owner: recording.input.ownerKey,
      text: editor.text,
      selection: editor.selection,
    });
  }, []);
  const pendingSend = useRef<{
    readonly owner: string;
    readonly capture: (draft: VoiceSendDraft) => void;
  } | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tracks mount so async transcription results skip a composer that has unmounted
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useFocusEffect(
    useCallback(() => {
      const ownerKey = input.ownerKey;
      if (!ownerKey || input.hidden) return;
      session.setOwnerFocused(ownerKey, true, input.prewarmOnFocus === true);
      return () => session.setOwnerFocused(ownerKey, false);
    }, [input.hidden, input.ownerKey, input.prewarmOnFocus, session]),
  );

  const start = useCallback(
    (touchAt?: number) => {
      const captured = latestInput.current;
      if (
        !captured.ownerKey ||
        captured.disabled ||
        voiceInputBlocksSubmission(session.controller.currentState)
      )
        return;
      const owner = captured.ownerKey;
      const original = captured.readDraftMessage();
      setLiveDraft(null);
      const recording = {
        input: captured,
        transcript: "",
        editor: null as LiveDictationDraft | null,
      };
      recordingRef.current = recording;
      // The raw words are already in the draft; cleanup replaces them only if nothing touched
      // the draft since and no new dictation owns it, so a slow or failed cleanup loses nothing.
      const cleanUpCommitted = (text: string, selection: ComposerEditorSelection) => {
        if (!dictationCleanupEnabled()) return;
        const span = locateDictation(
          text,
          recording.editor?.speechOnly() ?? text.slice(captured.selection.start, selection.end),
          selection.end,
        );
        if (!span) return;
        void cleanUpDictation(text, span).then((cleaned) => {
          if (
            cleaned === null ||
            cleaned === text.slice(span.start, span.end) ||
            captured.readDraftMessage() !== text ||
            voiceInputBlocksSubmission(session.controller.currentState)
          )
            return;
          const delta = cleaned.length - (span.end - span.start);
          const shift = (offset: number) => (offset >= span.end ? offset + delta : offset);
          captured.onChangeDraftMessage(text.slice(0, span.start) + cleaned + text.slice(span.end));
          if (mounted.current && latestInput.current.ownerKey === owner) {
            latestInput.current.onChangeSelection({
              start: shift(selection.start),
              end: shift(selection.end),
            });
          }
        });
      };
      const commitDraft = (text: string, selection: ComposerEditorSelection) => {
        const keep = () => {
          captured.onChangeDraftMessage(text);
          if (mounted.current && latestInput.current.ownerKey === owner) {
            latestInput.current.onChangeSelection(selection);
            acknowledgeHaptic();
          }
          cleanUpCommitted(text, selection);
        };
        const request = pendingSend.current;
        const previousText = captured.readDraftMessage();
        if (previousText !== null && request !== null && request.owner === owner) {
          request.capture({
            text,
            previousText,
            restore: () => {
              const currentText = captured.readDraftMessage();
              if (currentText === previousText) keep();
              else if (currentText !== text) {
                saveInterruptedWords(
                  owner,
                  recording.editor?.speechOnly() ??
                    text.slice(captured.selection.start, selection.end),
                );
              }
            },
          });
        } else {
          keep();
        }
      };
      void session.start({
        ...createVoiceInputTarget(
          owner,
          () => (recording.editor ? original : captured.readDraftMessage()),
          commitDraft,
          captured.selection,
        ),
        commitLiveTranscript: (transcript) => {
          const editor = recording.editor;
          if (!editor) return false;
          const manual = editor.withoutSpeech();
          editor.receive(transcript);
          if (captured.readDraftMessage() === manual.text)
            commitDraft(editor.text, editor.selection);
          else saveInterruptedWords(owner, editor.speechOnly());
          return true;
        },
        label: captured.label,
        ...(touchAt !== undefined ? { touchAt } : {}),
        recoverPartial: () => recording.editor?.speechOnly() ?? recording.transcript,
        onPartial: (text) => {
          recording.transcript = text;
          if (recording.editor && recordingRef.current === recording && mounted.current) {
            if (recording.editor.receive(text)) publishLiveEditor();
          }
        },
      });
    },
    [publishLiveEditor, session],
  );

  const enableLiveEditing = () => {
    const captured = latestInput.current;
    const recording = recordingRef.current;
    const text = captured.readDraftMessage();
    if (
      !captured.onEditDraftMessage ||
      !captured.ownerKey ||
      text === null ||
      recording?.input.ownerKey !== captured.ownerKey ||
      recording.editor ||
      session.ownerKey !== captured.ownerKey ||
      !voiceInputBlocksSubmission(session.controller.currentState)
    )
      return;
    recording.editor = new LiveDictationDraft(text, recording.input.selection);
    recording.editor.receive(recording.transcript);
    publishLiveEditor();
  };
  const editLiveText = (text: string, previous?: string) => {
    const captured = latestInput.current;
    const recording = recordingRef.current;
    if (
      !recording?.editor ||
      recording.input.ownerKey !== captured.ownerKey ||
      !voiceInputBlocksSubmission(session.controller.currentState)
    )
      return false;
    recording.editor.edit(text, previous);
    const manual = recording.editor.withoutSpeech();
    if (manual.text !== captured.readDraftMessage()) captured.onEditDraftMessage?.(manual.text);
    publishLiveEditor();
    return true;
  };
  const selectLiveText = (selection: ComposerEditorSelection) => {
    const recording = recordingRef.current;
    if (
      !recording?.editor ||
      recording.input.ownerKey !== latestInput.current.ownerKey ||
      !voiceInputBlocksSubmission(session.controller.currentState)
    )
      return false;
    if (recording.editor.select(selection)) publishLiveEditor();
    return true;
  };
  const cancel = () => {
    const captured = latestInput.current;
    const recording = recordingRef.current;
    if (
      recording?.editor &&
      recording.input.ownerKey === captured.ownerKey &&
      voiceInputBlocksSubmission(session.controller.currentState)
    ) {
      const manual = recording.editor.withoutSpeech();
      if (captured.readDraftMessage() === manual.text) {
        captured.onChangeDraftMessage(manual.text);
        captured.onChangeSelection(manual.selection);
      }
    }
    session.cancel(captured.ownerKey);
  };
  const finishForSend = useCallback(async () => {
    const owner = latestInput.current.ownerKey;
    if (owner === null || session.ownerKey !== owner || pendingSend.current !== null) return null;
    const result: { draft: VoiceSendDraft | null } = { draft: null };
    pendingSend.current = {
      owner,
      capture: (draft) => {
        result.draft = draft;
      },
    };
    try {
      await session.controller.stop();
    } finally {
      pendingSend.current = null;
    }
    if (!mounted.current || latestInput.current.ownerKey !== owner || session.ownerKey !== owner) {
      result.draft?.restore();
      return null;
    }
    return result.draft;
  }, [session]);

  const owns = global.ownerKey === input.ownerKey;
  const state = owns ? global.state : IDLE_STATE;
  const owner = input.ownerKey;
  const recovered = useSyncExternalStore(
    (listener) => (owner ? subscribeDeviceMark(recoveryKey(owner), listener) : () => {}),
    () => (owner ? recoveredDictation(owner) : ""),
  );
  const isBusy = voiceInputBlocksSubmission(state);
  return {
    recovered,
    discardRecovered: () => {
      if (owner) consumeRecoveredWords(owner, recovered);
    },
    insertRecovered: () => {
      if (!owner || latestInput.current.ownerKey !== owner || isBusy) return;
      const draft = input.readDraftMessage();
      if (draft === null) return;
      consumeRecoveredWords(owner, recovered, (words) => {
        const joined = draft + (draft && !/\s$/u.test(draft) ? " " : "") + words;
        input.onChangeDraftMessage(joined);
        input.onChangeSelection({ start: joined.length, end: joined.length });
      });
    },
    isAvailable: global.isAvailable && (!global.isBusy || global.ownerKey === input.ownerKey),
    state,
    audioLevels: global.audioLevels,
    elapsedSeconds: global.elapsedSeconds,
    partialText: owns ? global.partialText : "",
    /** The live transcript so far, read outside render. */
    readPartialText: () => {
      const snapshot = session.getSnapshot();
      return snapshot.ownerKey !== null && snapshot.ownerKey === latestInput.current.ownerKey
        ? snapshot.partialText
        : "";
    },
    subscribeLevel: session.subscribeLevel,
    draftHadText: owns && global.draftHadText,
    isBusy,
    freezesEditor: isBusy,
    blocksSubmission: isBusy,
    start,
    startLive: (touchAt?: number) => {
      start(touchAt);
      enableLiveEditing();
    },
    liveDraft: isBusy && liveDraft?.owner === owner ? liveDraft : null,
    enableLiveEditing,
    editLiveText,
    selectLiveText,
    finishForSend,
    stop: () =>
      owner !== null && session.ownerKey === owner ? session.controller.stop() : Promise.resolve(),
    cancel,
    sendPending:
      global.pendingSendOwnerKey !== null && global.pendingSendOwnerKey === input.ownerKey,
    /** Finishes dictation and calls `send` once the transcript is in the draft. */
    queueSend: (send: () => void) =>
      input.ownerKey !== null && session.queueSend(input.ownerKey, send),
  };
}
