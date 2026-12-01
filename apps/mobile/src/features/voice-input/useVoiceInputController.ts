import { useFocusEffect } from "@react-navigation/native";
import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";
import {
  voiceInputBlocksSubmission,
  type VoiceInputState,
} from "@t3tools/client-runtime/voice-input";

import { acknowledgeHaptic } from "../../lib/appHapticAcknowledgment";
import type { ComposerEditorSelection } from "../../components/ComposerEditor";
import { consumeRecoveredWords, recoveredDictation, recoveryKey } from "./interruptedWords";
import { subscribeDeviceMark } from "../threads/personal/deviceMarks";
import { useGlobalVoiceInput } from "./VoiceInputProvider";
import { createVoiceInputTarget } from "./voiceInputSession";

const IDLE_STATE: VoiceInputState = { phase: "idle", error: null, errorAction: null };

export function useVoiceInputController(input: {
  readonly ownerKey: string | null;
  readonly label: string;
  readonly readDraftMessage: () => string | null;
  readonly selection: ComposerEditorSelection;
  readonly disabled?: boolean;
  readonly hidden?: boolean;
  readonly onChangeDraftMessage: (value: string) => void;
  readonly onChangeSelection: (selection: ComposerEditorSelection) => void;
}) {
  const global = useGlobalVoiceInput();
  const { session } = global;
  const latestInput = useRef(input);
  // oxlint-disable-next-line react/refs -- Transcription finishes asynchronously and must reach the composer's current selection setter, not the one captured at start.
  latestInput.current = input;
  const mounted = useRef(true);
  const commit = useRef<{ readonly text: string } | null>(null);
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
      session.setOwnerFocused(ownerKey, true);
      return () => session.setOwnerFocused(ownerKey, false);
    }, [input.hidden, input.ownerKey, session]),
  );

  const start = useCallback(() => {
    const captured = latestInput.current;
    if (!captured.ownerKey || captured.disabled) return;
    void session.start({
      ...createVoiceInputTarget(
        captured.ownerKey,
        captured.readDraftMessage,
        (text, selection) => {
          captured.onChangeDraftMessage(text);
          commit.current = { text };
          if (mounted.current && latestInput.current.ownerKey === captured.ownerKey) {
            latestInput.current.onChangeSelection(selection);
            acknowledgeHaptic();
          }
        },
        captured.selection,
      ),
      label: captured.label,
    });
  }, [session]);
  const finishForSend = useCallback(async () => {
    const owner = latestInput.current.ownerKey;
    if (owner === null || session.ownerKey !== owner) return null;
    const before = commit.current;
    await session.controller.stop();
    return mounted.current &&
      latestInput.current.ownerKey === owner &&
      session.ownerKey === owner &&
      commit.current !== before
      ? (commit.current?.text ?? null)
      : null;
  }, [session]);

  const state = global.ownerKey === input.ownerKey ? global.state : IDLE_STATE;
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
    partialText: global.ownerKey === input.ownerKey ? global.partialText : "",
    isBusy,
    freezesEditor: isBusy,
    blocksSubmission: isBusy,
    start,
    finishForSend,
    stop: global.stop,
    cancel: global.cancel,
  };
}
