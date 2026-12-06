import type { VoiceInputPhase } from "@t3tools/client-runtime/voice-input";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

import * as Haptics from "../../lib/appHaptics";
import {
  awaitsReplyGrace,
  createTurnDetector,
  sampleTurn,
  stepVoiceConversation,
  VOICE_CONVERSATION_OFF,
  VOICE_RELISTEN_DELAY_MS,
  VOICE_REPLY_GRACE_MS,
  type VoiceConversationEffect,
  type VoiceConversationEvent,
  type VoiceConversationState,
  type VoiceConversationStatus,
  type VoiceSendOutcome,
} from "./voiceConversation";

// One microphone, so at most one thread holds a voice conversation. The thread menu turns it on
// and off; the thread's composer runs it.
let conversationThreadKey: string | null = null;
const listeners = new Set<() => void>();

export function setVoiceConversationThread(threadKey: string | null): void {
  if (conversationThreadKey === threadKey) return;
  conversationThreadKey = threadKey;
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** The thread whose voice conversation is on, or null. */
export function useVoiceConversationThread(): string | null {
  return useSyncExternalStore(subscribe, () => conversationThreadKey);
}

export type VoiceConversationReply = {
  /** The newest finished assistant message, or null. */
  readonly latestId: string | null;
  /** Its Markdown, for live voice to tell. */
  readonly latestText: string | null;
  /** Reads the newest reply aloud; `onEnd` runs once when it finishes or stops. */
  readonly speak: (onEnd: () => void) => void;
  readonly stopSpeaking: () => void;
};

export type VoiceConversationInput = {
  /** Null where a voice conversation is unavailable, such as a draft. */
  readonly threadKey: string | null;
  /** Dictation can start in this composer now. */
  readonly canListen: boolean;
  /** The agent is working or a send is in flight. */
  readonly busy: boolean;
  readonly dictationPhase: VoiceInputPhase;
  readonly startDictation: () => void;
  readonly cancelDictation: () => void;
  readonly finishAndSend: () => Promise<VoiceSendOutcome>;
  readonly readTranscript: () => string;
  readonly subscribeLevel: (listener: (level: number) => void) => () => void;
  readonly reply: VoiceConversationReply | null;
  readonly onUnavailable: () => void;
};

/** Runs the state machine's effects against the composer's dictation and the reply reader. */
function createVoiceConversationRunner(
  latest: { readonly current: VoiceConversationInput },
  publish: (state: VoiceConversationState) => void,
) {
  const read = () => latest.current;
  let state = VOICE_CONVERSATION_OFF;
  const queue: VoiceConversationEvent[] = [];
  let draining = false;
  let dictationActive = false;
  let listenTimer: ReturnType<typeof setTimeout> | null = null;

  function clearListenTimer() {
    if (listenTimer !== null) clearTimeout(listenTimer);
    listenTimer = null;
  }

  function runEffect(effect: VoiceConversationEffect) {
    const current = read();
    switch (effect) {
      case "listen":
        clearListenTimer();
        listenTimer = setTimeout(() => {
          listenTimer = null;
          if (state.status !== "listening") return;
          if (!read().canListen) {
            dispatch({ type: "dictationEnded" });
            return;
          }
          read().startDictation();
        }, VOICE_RELISTEN_DELAY_MS);
        return;
      case "send":
        void current.finishAndSend().then(
          (outcome) => settleSend(outcome),
          () => settleSend("failed"),
        );
        return;
      case "speak":
        if (current.reply === null) {
          dispatch({ type: "speechEnded" });
          return;
        }
        current.reply.speak(() => dispatch({ type: "speechEnded" }));
        return;
      case "stopSpeaking":
        current.reply?.stopSpeaking();
        return;
      case "cancelDictation":
        clearListenTimer();
        if (dictationActive) current.cancelDictation();
        return;
    }
  }

  function settleSend(outcome: VoiceSendOutcome) {
    const current = read();
    dispatch({
      type: "sendSettled",
      outcome,
      busy: current.busy,
      latestReplyId: current.reply?.latestId ?? null,
    });
  }

  // Effects can report back synchronously (stopping speech ends it), so events queue.
  function dispatch(event: VoiceConversationEvent) {
    queue.push(event);
    if (draining) return;
    draining = true;
    try {
      while (queue.length > 0) {
        const next = queue.shift()!;
        const previous = state;
        const step = stepVoiceConversation(previous, next);
        state = step.state;
        if (step.state !== previous) publish(step.state);
        if (previous.status !== "off" && step.state.status === "off") {
          clearListenTimer();
          if (next.type !== "stop") {
            if (next.type === "sendSettled") {
              void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
            }
            if (conversationThreadKey === read().threadKey) setVoiceConversationThread(null);
          }
        }
        if (next.type === "endOfTurn" && step.state.status === "sending") {
          void Haptics.selectionAsync();
        }
        for (const effect of step.effects) runEffect(effect);
      }
    } finally {
      draining = false;
    }
  }

  return {
    dispatch,
    clearListenTimer,
    status: () => state.status,
    /** Tracks dictation so the loop notices it ending on its own. */
    observeDictation(phase: VoiceInputPhase) {
      if (phase === "preparing" || phase === "recording") {
        dictationActive = true;
      } else if (phase === "idle" || phase === "error") {
        if (dictationActive && state.status === "listening") dispatch({ type: "dictationEnded" });
        dictationActive = false;
      }
    },
  };
}

export function useVoiceConversation(input: VoiceConversationInput) {
  const activeThread = useVoiceConversationThread();
  const enabled = input.threadKey !== null && activeThread === input.threadKey;
  const [state, setState] = useState<VoiceConversationState>(VOICE_CONVERSATION_OFF);
  const latest = useRef(input);
  // oxlint-disable-next-line react/refs -- effects run from timers and audio callbacks and must reach the current props.
  latest.current = input;
  // oxlint-disable-next-line react/refs -- the runner reads the ref only from timers, audio callbacks and effects, never during render.
  const [runner] = useState(() => createVoiceConversationRunner(latest, setState));
  const { dispatch } = runner;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- starts or stops the loop when the thread menu or the stop button changes which thread holds it
  useEffect(() => {
    const status = runner.status();
    if (enabled && status === "off") {
      if (!latest.current.canListen && !latest.current.busy) {
        setVoiceConversationThread(null);
        latest.current.onUnavailable();
        return;
      }
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      dispatch({
        type: "start",
        busy: latest.current.busy,
        latestReplyId: latest.current.reply?.latestId ?? null,
      });
    } else if (!enabled && status !== "off") {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      dispatch({ type: "stop" });
    }
  }, [enabled, runner, dispatch]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- notices dictation ending on its own (cancel, error) so the loop stops instead of waiting forever
  useEffect(() => {
    runner.observeDictation(input.dictationPhase);
  }, [input.dictationPhase, runner]);

  const latestReplyId = input.reply?.latestId ?? null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows the agent's run so the loop reads the reply once it settles
  useEffect(() => {
    if (runner.status() === "off") return;
    dispatch({ type: "agent", busy: input.busy, latestReplyId });
  }, [input.busy, latestReplyId, runner, dispatch]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- listens again when the agent stops without a new reply
  useEffect(() => {
    if (!awaitsReplyGrace(state, input.busy, latestReplyId)) return;
    const timer = setTimeout(
      () =>
        dispatch({
          type: "replyGraceElapsed",
          latestReplyId: latest.current.reply?.latestId ?? null,
        }),
      VOICE_REPLY_GRACE_MS,
    );
    return () => clearTimeout(timer);
  }, [state, input.busy, latestReplyId, dispatch]);

  const recording = state.status === "listening" && input.dictationPhase === "recording";
  const { subscribeLevel } = input;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- ends the person's turn after a pause, timed against the recorder's metering ticks
  useEffect(() => {
    if (!recording) return;
    let detector = createTurnDetector(Date.now());
    return subscribeLevel((level) => {
      if (runner.status() !== "listening") return;
      const result = sampleTurn(detector, {
        at: Date.now(),
        level,
        transcript: latest.current.readTranscript(),
      });
      detector = result.detector;
      if (result.ended) {
        dispatch({ type: "endOfTurn", latestReplyId: latest.current.reply?.latestId ?? null });
      }
    });
  }, [recording, subscribeLevel, runner, dispatch]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- ends the conversation when its composer goes away or switches thread
  useEffect(() => {
    const threadKey = input.threadKey;
    return () => {
      runner.clearListenTimer();
      if (runner.status() !== "off") dispatch({ type: "stop" });
      if (threadKey !== null && conversationThreadKey === threadKey) {
        setVoiceConversationThread(null);
      }
    };
  }, [input.threadKey, runner, dispatch]);

  const status: VoiceConversationStatus = enabled ? state.status : "off";
  return {
    status,
    /** The microphone is opening for the next turn. */
    openingMic: status === "listening" && input.dictationPhase !== "recording",
    stop: () => setVoiceConversationThread(null),
  };
}
