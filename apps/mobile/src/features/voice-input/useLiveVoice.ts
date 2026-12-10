import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  estimateLiveVoiceCostUsd,
  liveVoiceStatus,
  LIVE_VOICE_OFF,
  type LiveVoiceStatus,
} from "@t3tools/client-runtime/personal/live-voice";
import { liveCaptions } from "@t3tools/client-runtime/personal/live-voice-transcript";
import { runAtomCommand, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  type EnvironmentId,
  type ThreadId,
  type VoiceLiveStartInput,
} from "@t3tools/contracts";
import { msg } from "gt-react-native";
import { useEffect, useLayoutEffect, useState, useSyncExternalStore } from "react";
import { AppState } from "react-native";

import * as Dialog from "../../components/ui/Dialog";
import { m } from "../../i18n/messages";
import { acquireAudioSession, releaseAudioSession } from "../../lib/audioSession";
import * as Haptics from "../../lib/appHaptics";
import { appAtomRegistry } from "../../state/atom-registry";
import { environmentServerConfigsAtom, serverEnvironment } from "../../state/server";
import { readEnvironmentScope } from "../../state/session";
import { personalClientSettingsAtom } from "../personal/host-client-settings";
import { readAloud, stopReadingFor } from "../threads/personal/readAloudPlayer";
import { openLiveVoiceConnection } from "./liveVoiceConnection";
import {
  LiveVoiceController,
  liveVoiceThreadContext,
  voiceLiveFailureReason,
  type LiveVoiceSnapshot,
} from "./liveVoiceController";

const OFF_SNAPSHOT: LiveVoiceSnapshot = { state: LIVE_VOICE_OFF, nowMs: 0 };

// One microphone, so at most one thread holds live voice. The composer's button and the thread
// menu turn it on, its pill and the menu turn it off; the thread's composer runs it.
let liveVoiceThreadKey: string | null = null;
const listeners = new Set<() => void>();

export function setLiveVoiceThread(threadKey: string | null): void {
  if (liveVoiceThreadKey === threadKey) return;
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

/** The thread's newest finished assistant reply, which live voice tells when it lands. */
export type LiveVoiceLatestReply = {
  readonly latestId: string | null;
  /** Its Markdown. */
  readonly latestText: string | null;
};

export type LiveVoiceInput = {
  /** Null where live voice is unavailable, such as a draft. */
  readonly threadKey: string | null;
  readonly environmentId: EnvironmentId;
  /** The thread a finished session's transcript is saved to. */
  readonly threadId: ThreadId | null;
  readonly threadTitle: string | null;
  /** The agent is working or a send is in flight. */
  readonly busy: boolean;
  /** Sends text as a message in this thread; false when the composer cannot right now. */
  readonly sendToAgent: (text: string) => Promise<boolean>;
  readonly readLatestReply: () => { readonly id: string; readonly text: string } | null;
};

/** Whether this host's reading voice command (Kokoro) can read for this connection. */
function canReadWithCommand(environmentId: EnvironmentId): boolean {
  const config = appAtomRegistry.get(environmentServerConfigsAtom).get(environmentId) ?? null;
  return (
    config?.environment.capabilities.voiceReading === true &&
    config.settings.voiceReadingCommand !== "" &&
    readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
  );
}

/** One controller per composer; it reads the composer's current props through a synced box. */
function createLiveVoiceController(initialInput: LiveVoiceInput) {
  let current = initialInput;
  // The thread a session started in: its transcript goes there even if the composer moved on.
  let session: { environmentId: EnvironmentId; threadId: ThreadId | null; key: string } | null =
    null;
  const controller = new LiveVoiceController({
    startSession: async (startInput: VoiceLiveStartInput) => {
      const { environmentId, threadId, threadKey } = current;
      session = { environmentId, threadId, key: `live-voice:${threadKey ?? ""}` };
      const result = await runAtomCommand(
        appAtomRegistry,
        serverEnvironment.startVoiceLive,
        {
          environmentId,
          input: {
            ...startInput,
            pace: appAtomRegistry.get(personalClientSettingsAtom).liveVoicePace,
          },
        },
        { label: "live voice", reportFailure: false },
      );
      if (result._tag === "Success") return result.value;
      throw new Error(startFailureMessage(squashAtomCommandFailure(result)));
    },
    saveTranscript: (sessionId, transcript) => {
      const target = session;
      if (target === null || target.threadId === null) return;
      void runAtomCommand(
        appAtomRegistry,
        serverEnvironment.saveVoiceLiveTranscript,
        {
          environmentId: target.environmentId,
          input: { threadId: target.threadId, sessionId, transcript },
        },
        { label: "live voice transcript", reportFailure: false },
      ).then((result) => {
        if (result._tag === "Success") return;
        Dialog.alert(
          m(msg("Voice transcript not saved")),
          errorDisplayMessage(squashAtomCommandFailure(result), m) ?? "",
        );
      });
    },
    readReplyAloud: (markdown, onEnd) => {
      const environmentId = session?.environmentId ?? current.environmentId;
      const key = session?.key ?? "live-voice:";
      readAloud({
        key,
        markdown,
        environmentId,
        registry: appAtomRegistry,
        withCommand: canReadWithCommand(environmentId),
        speed: appAtomRegistry.get(personalClientSettingsAtom).voiceReadingSpeed,
        withinLiveVoiceCall: true,
        onEnd,
      });
      return () => void stopReadingFor(key);
    },
    sendToAgent: (text) => current.sendToAgent(text),
    readLatestReply: () => current.readLatestReply(),
    openConnection: openLiveVoiceConnection,
    acquireAudio: (onLost) => {
      const token = acquireAudioSession("recording", onLost);
      return () => void releaseAudioSession(token).catch(() => {});
    },
  });
  return {
    controller,
    getInput: () => current,
    setInput: (next: LiveVoiceInput) => {
      current = next;
    },
  };
}

/**
 * Live voice for one thread: a GPT-Live conversation whose requests go to the thread's agent
 * through the composer's send, and which tells the agent's replies back. Leaving the thread or
 * the app ends it.
 */
export function useLiveVoice(input: LiveVoiceInput) {
  const activeThread = useLiveVoiceThread();
  const enabled = input.threadKey !== null && activeThread === input.threadKey;
  const [{ controller, getInput, setInput }] = useState(() => createLiveVoiceController(input));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps WebRTC and timer callbacks pointed at the latest composer props without mutating a ref during render
  useLayoutEffect(() => {
    setInput(input);
  }, [setInput, input]);
  const { state, nowMs } = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
    () => OFF_SNAPSHOT,
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- starts or ends the WebRTC session when the thread menu or the pill changes which thread holds live voice
  useEffect(() => {
    if (enabled && !controller.isActive()) {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      const current = getInput();
      void controller.start(
        liveVoiceThreadContext(current.threadTitle, current.readLatestReply()?.text ?? null),
      );
    } else if (!enabled && controller.isActive()) {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      controller.stop();
    }
  }, [enabled, controller, getInput]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a session that ended itself (idle, length cap, failure, dictation taking the microphone) clears the thread menu's check
  useEffect(() => {
    if (state.phase !== "off" && state.phase !== "failed") return;
    const threadKey = getInput().threadKey;
    if (threadKey !== null && liveVoiceThreadKey === threadKey && !controller.isActive()) {
      if (state !== LIVE_VOICE_OFF) setLiveVoiceThread(null);
    }
  }, [state, controller, getInput]);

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
    standby: state.standby,
    captions: liveCaptions(state.transcript, 6),
    muted: state.muted,
    liveSeconds,
    costUsd,
    toggleMute: () => {
      void Haptics.selectionAsync();
      controller.setMuted(!state.muted);
    },
    start: () => {
      if (input.threadKey !== null) setLiveVoiceThread(input.threadKey);
    },
    stop: () => setLiveVoiceThread(null),
  };
}
