import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  estimateLiveVoiceCostUsd,
  liveVoiceStatus,
  LIVE_VOICE_OFF,
  type LiveVoiceStatus,
} from "@t3tools/client-runtime/personal/live-voice";
import { runAtomCommand, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, VoiceLiveStartInput } from "@t3tools/contracts";
import { msg } from "gt-react-native";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { AppState } from "react-native";

import * as Dialog from "../../components/ui/Dialog";
import { m } from "../../i18n/messages";
import { acquireAudioSession, releaseAudioSession } from "../../lib/audioSession";
import * as Haptics from "../../lib/appHaptics";
import { appAtomRegistry } from "../../state/atom-registry";
import { serverEnvironment } from "../../state/server";
import { openLiveVoiceConnection } from "./liveVoiceConnection";
import {
  LiveVoiceController,
  liveVoiceThreadContext,
  voiceLiveFailureReason,
  type LiveVoiceSnapshot,
} from "./liveVoiceController";
import { setVoiceConversationThread } from "./useVoiceConversation";

const OFF_SNAPSHOT: LiveVoiceSnapshot = { state: LIVE_VOICE_OFF, nowMs: 0 };

// One microphone, so at most one thread holds live voice, and never beside a voice conversation.
// The thread menu turns it on and off; the thread's composer runs it.
let liveVoiceThreadKey: string | null = null;
const listeners = new Set<() => void>();

export function setLiveVoiceThread(threadKey: string | null): void {
  if (liveVoiceThreadKey === threadKey) return;
  if (threadKey !== null) setVoiceConversationThread(null);
  liveVoiceThreadKey = threadKey;
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** The thread whose live voice is on, or null. */
export function useLiveVoiceThread(): string | null {
  return useSyncExternalStore(subscribe, () => liveVoiceThreadKey);
}

function startFailureMessage(error: unknown): string {
  switch (voiceLiveFailureReason(error)) {
    case "no-api-key":
      return m(
        msg(
          "Live voice needs an OpenAI API key on the host. Add OPENAI_API_KEY to a provider on the Mac, then try again.",
        ),
      );
    case "quota":
      return m(
        msg(
          "The OpenAI API key that pays for live voice is out of quota or over its spending limit.",
        ),
      );
    default:
      return errorDisplayMessage(error, m) ?? m(msg("Live voice could not start."));
  }
}

export type LiveVoiceInput = {
  /** Null where live voice is unavailable, such as a draft. */
  readonly threadKey: string | null;
  readonly environmentId: EnvironmentId;
  readonly threadTitle: string | null;
  /** The agent is working or a send is in flight. */
  readonly busy: boolean;
  /** Sends text as a message in this thread; false when the composer cannot right now. */
  readonly sendToAgent: (text: string) => Promise<boolean>;
  readonly readLatestReply: () => { readonly id: string; readonly text: string } | null;
};

/** One controller per composer; it reads the composer's current props through `latest`. */
function createLiveVoiceController(latest: { readonly current: LiveVoiceInput }) {
  return new LiveVoiceController({
    startSession: async (startInput: VoiceLiveStartInput) => {
      const result = await runAtomCommand(
        appAtomRegistry,
        serverEnvironment.startVoiceLive,
        { environmentId: latest.current.environmentId, input: startInput },
        { label: "live voice", reportFailure: false },
      );
      if (result._tag === "Success") return result.value;
      throw new Error(startFailureMessage(squashAtomCommandFailure(result)));
    },
    sendToAgent: (text) => latest.current.sendToAgent(text),
    readLatestReply: () => latest.current.readLatestReply(),
    openConnection: openLiveVoiceConnection,
    acquireAudio: (onLost) => {
      const token = acquireAudioSession("recording", onLost);
      return () => void releaseAudioSession(token).catch(() => {});
    },
  });
}

/**
 * Live voice for one thread: a GPT-Live conversation whose requests go to the thread's agent
 * through the composer's send, and which tells the agent's replies back. Leaving the thread or
 * the app ends it.
 */
export function useLiveVoice(input: LiveVoiceInput) {
  const activeThread = useLiveVoiceThread();
  const enabled = input.threadKey !== null && activeThread === input.threadKey;
  const latest = useRef(input);
  // oxlint-disable-next-line react/refs -- the controller reads the ref from WebRTC and timer callbacks, never during render.
  latest.current = input;
  // oxlint-disable-next-line react/refs -- the controller reads the ref only from callbacks, never during render.
  const [controller] = useState(() => createLiveVoiceController(latest));
  const { state, nowMs } = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
    () => OFF_SNAPSHOT,
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- starts or ends the WebRTC session when the thread menu or the pill changes which thread holds live voice
  useEffect(() => {
    if (enabled && !controller.isActive()) {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      const current = latest.current;
      void controller.start(
        liveVoiceThreadContext(current.threadTitle, current.readLatestReply()?.text ?? null),
      );
    } else if (!enabled && controller.isActive()) {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      controller.stop();
    }
  }, [enabled, controller]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a session that ended itself (idle, length cap, failure, dictation taking the microphone) clears the thread menu's check
  useEffect(() => {
    if (state.phase !== "off" && state.phase !== "failed") return;
    const threadKey = latest.current.threadKey;
    if (threadKey !== null && liveVoiceThreadKey === threadKey && !controller.isActive()) {
      if (state !== LIVE_VOICE_OFF) setLiveVoiceThread(null);
    }
  }, [state, controller]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a failed start or dropped connection is shown once
  useEffect(() => {
    if (state.phase !== "failed" || state.error === null) return;
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    Dialog.alert(m(msg("Live voice stopped")), state.error);
  }, [state.phase, state.error]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the session when the thread's agent starts and finishes, so a finished reply is spoken
  useEffect(() => {
    controller.setAgentBusy(input.busy);
  }, [controller, input.busy]);

  const active = state.phase === "connecting" || state.phase === "live";
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the app leaving the foreground hangs up at once; the session has no background audio
  useEffect(() => {
    if (!active) return;
    const subscription = AppState.addEventListener("change", (next) => {
      if (next !== "background") return;
      controller.stop(true);
      setLiveVoiceThread(null);
    });
    return () => subscription.remove();
  }, [active, controller]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- ends the session when its composer goes away or switches thread
  useEffect(() => {
    const threadKey = input.threadKey;
    return () => {
      controller.stop();
      if (threadKey !== null && liveVoiceThreadKey === threadKey) setLiveVoiceThread(null);
    };
  }, [input.threadKey, controller]);

  const status: LiveVoiceStatus = liveVoiceStatus(state, nowMs);
  const liveSeconds = state.liveSinceMs === null ? 0 : (nowMs - state.liveSinceMs) / 1000;
  const costUsd =
    state.session === null
      ? null
      : estimateLiveVoiceCostUsd({
          usage: state.usage,
          pricing: state.session.pricing,
          liveSeconds,
        });

  return {
    status,
    muted: state.muted,
    liveSeconds,
    costUsd,
    toggleMute: () => {
      void Haptics.selectionAsync();
      controller.setMuted(!state.muted);
    },
    stop: () => setLiveVoiceThread(null),
  };
}
