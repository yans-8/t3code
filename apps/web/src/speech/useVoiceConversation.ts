import type { VoiceInputState } from "@t3tools/client-runtime/voice-input";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { msg } from "gt-react";
import { useEffect, useRef, useState } from "react";

import { useStableCallback } from "~/hooks/useStableCallback";
import { m } from "../i18n/messages";
import { readLatestAssistantReply } from "../state/entities";
import { claimReading, readingKeyForReply } from "./readAloud";
import { warmReadingCommand } from "./readingVoice";
import { getClientSettings } from "../hooks/useSettings";
import {
  canSpeakReplies,
  speakText,
  spokenReplyText,
  VOICE_END_OF_SPEECH_MS,
  VOICE_SILENCE_LEVEL,
  VOICE_SPEECH_LEVEL,
} from "./voiceConversation";

export type VoiceConversationStatus =
  | "off"
  | "opening-mic"
  | "listening"
  | "transcribing"
  | "working"
  | "speaking"
  | "paused";

/**
 * Hands-free turns in one thread: dictation opens when the agent is idle, a pause after speech
 * sends it, and the agent's reply is read aloud before the microphone opens again. Transcription
 * uses the destination chosen in Voice settings; replies use the thread environment's reading voice
 * command when one is set, otherwise the system voice on this device.
 */
export function useVoiceConversation(input: {
  /** Voice mode belongs to one thread; another thread in this composer starts with it off. */
  readonly ownerKey: string;
  readonly threadRef: ScopedThreadRef | null;
  /** The agent is working or a send is in flight. */
  readonly busy: boolean;
  readonly canListen: boolean;
  readonly draftText: string;
  readonly speech: {
    readonly state: VoiceInputState;
    readonly level: number;
    readonly start: () => Promise<void>;
    readonly cancel: () => void;
  };
  /** Sends the draft; while dictating, sends once the transcript lands. */
  readonly submit: () => void;
}) {
  const [enabledFor, setEnabledFor] = useState<string | null>(null);
  const [speechPlayback, setSpeechPlayback] = useState<"idle" | "preparing" | "playing">("idle");
  const speaking = speechPlayback !== "idle";
  const enabled = enabledFor === input.ownerKey;
  const phase = input.speech.state.phase;
  const recording = phase === "recording";
  const { busy, canListen, draftText } = input;
  const level = input.speech.level;

  // Refs, not state: the effects below act on them within the same commit.
  const stopSpeechRef = useRef<(() => void) | null>(null);
  const releaseReadingRef = useRef<(() => void) | null>(null);
  const speakingRef = useRef(false);
  const listenArmedRef = useRef(false);
  const listeningRef = useRef(false);
  const heardSpeechRef = useRef(false);
  const silenceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wasBusyRef = useRef(busy);
  const draftAtSpeechRef = useRef("");

  const stopSpeaking = useStableCallback(() => {
    stopSpeechRef.current?.();
    stopSpeechRef.current = null;
    releaseReadingRef.current?.();
    releaseReadingRef.current = null;
    speakingRef.current = false;
    setSpeechPlayback("idle");
  });

  /** Skips the rest of the spoken reply and listens for the next turn. */
  const skipSpeaking = useStableCallback(() => {
    listenArmedRef.current = true;
    stopSpeaking();
  });

  const listenIfWaiting = useStableCallback(() => {
    if (!listenArmedRef.current || speakingRef.current) return;
    listenArmedRef.current = false;
    listeningRef.current = true;
    void input.speech.start();
  });

  const speakLatestReply = useStableCallback(() => {
    const threadRef = input.threadRef;
    const reply = threadRef ? readLatestAssistantReply(threadRef) : null;
    const text = reply
      ? spokenReplyText(reply.text, m(msg("The full reply is in the thread.")))
      : "";
    if (!threadRef || !reply || !text) {
      listenArmedRef.current = true;
      return;
    }
    listenArmedRef.current = false;
    draftAtSpeechRef.current = input.draftText;
    speakingRef.current = true;
    setSpeechPlayback("preparing");
    // Stopped from elsewhere (the stop shortcut, the reply's button), it is the person interrupting.
    const release = claimReading(
      readingKeyForReply(threadRef, reply.id),
      (reason) => (reason === "stopped" ? skipSpeaking() : stopSpeaking()),
      undefined,
      threadRef,
    );
    releaseReadingRef.current = release;
    stopSpeechRef.current = speakText(
      text,
      () => {
        stopSpeechRef.current = null;
        releaseReadingRef.current?.();
        releaseReadingRef.current = null;
        speakingRef.current = false;
        listenArmedRef.current = true;
        setSpeechPlayback("idle");
      },
      undefined,
      threadRef.environmentId,
      () => {
        release.markPlaying();
        setSpeechPlayback("playing");
      },
    );
  });

  const endTurn = useStableCallback(() => {
    listeningRef.current = false;
    input.submit();
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the agent's reply aloud when its run settles while voice mode is on
  useEffect(() => {
    const wasBusy = wasBusyRef.current;
    wasBusyRef.current = busy;
    if (enabled && wasBusy && !busy) speakLatestReply();
  }, [enabled, busy, speakLatestReply]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- opens the microphone once voice mode is waiting for the person
  useEffect(() => {
    if (enabled && !speaking && !busy && canListen && phase === "idle") listenIfWaiting();
  }, [enabled, speaking, busy, canListen, phase, listenIfWaiting]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- ends the person's turn after a pause, timed against the recording's microphone level
  useEffect(() => {
    const clearSilence = () => {
      if (silenceTimerRef.current !== null) clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = null;
    };
    if (!enabled || !recording) {
      heardSpeechRef.current = false;
      clearSilence();
      return;
    }
    if (level >= VOICE_SILENCE_LEVEL) {
      clearSilence();
      if (level >= VOICE_SPEECH_LEVEL) heardSpeechRef.current = true;
      return;
    }
    if (!heardSpeechRef.current || silenceTimerRef.current !== null) return;
    silenceTimerRef.current = setTimeout(() => {
      silenceTimerRef.current = null;
      heardSpeechRef.current = false;
      endTurn();
    }, VOICE_END_OF_SPEECH_MS);
  }, [enabled, recording, level, endTurn]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- stops the system voice when the person talks or types, or the agent starts again
  useEffect(() => {
    if (speaking && (phase !== "idle" || busy || draftText !== draftAtSpeechRef.current))
      stopSpeaking();
  }, [speaking, phase, busy, draftText, stopSpeaking]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- releases the system voice and pause timer when voice mode ends or the composer unmounts
  useEffect(() => {
    if (!enabled) return;
    return () => {
      stopSpeechRef.current?.();
      stopSpeechRef.current = null;
      releaseReadingRef.current?.();
      releaseReadingRef.current = null;
      speakingRef.current = false;
      listenArmedRef.current = false;
      if (silenceTimerRef.current !== null) clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = null;
    };
  }, [enabled]);

  const toggle = useStableCallback(() => {
    if (!enabled) {
      if (input.threadRef)
        warmReadingCommand(input.threadRef.environmentId, getClientSettings().voiceReadingSpeed);
      listenArmedRef.current = true;
      setEnabledFor(input.ownerKey);
      return;
    }
    setEnabledFor(null);
    stopSpeaking();
    listenArmedRef.current = false;
    if (listeningRef.current && (phase === "preparing" || phase === "recording")) {
      input.speech.cancel();
    }
    listeningRef.current = false;
  });

  const status: VoiceConversationStatus = !enabled
    ? "off"
    : speaking
      ? "speaking"
      : phase === "preparing"
        ? "opening-mic"
        : phase === "recording"
          ? "listening"
          : phase === "transcribing" || phase === "post-processing"
            ? "transcribing"
            : busy
              ? "working"
              : "paused";

  return {
    supported: canSpeakReplies(),
    enabled,
    status,
    playbackStarted: speechPlayback === "playing",
    toggle,
    skipSpeaking,
  };
}
