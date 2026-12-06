import {
  AuthOrchestrationOperateScope,
  type ScopedThreadRef,
  type VoiceLiveStartInput,
  type VoiceTranscript,
} from "@t3tools/contracts";
import { liveCaptions } from "@t3tools/client-runtime/personal/live-voice-transcript";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { runAtomCommand, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { msg } from "gt-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

import { useStableCallback } from "~/hooks/useStableCallback";
import { toastManager } from "../components/ui/toast";
import { getClientSettings, updateClientSettings, useClientSettings } from "../hooks/useSettings";
import { m } from "../i18n/messages";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { readLatestAssistantReply } from "../state/entities";
import { readEnvironment } from "../state/environments";
import { serverEnvironment } from "../state/server";
import { readEnvironmentScope } from "../state/session";
import {
  estimateLiveVoiceCostUsd,
  liveVoiceStatus,
  LIVE_VOICE_OFF,
  nextReadingSpeed,
  type LiveVoiceStatus,
} from "./liveVoice";
import { LiveVoiceController, type LiveVoiceSnapshot } from "./liveVoiceSession";
import { requestMicrophone } from "./requestMicrophone";
import { replyProse, speakText } from "./replySpeech";

const CONTEXT_REPLY_CHARACTERS = 800;
const OFF_SNAPSHOT: LiveVoiceSnapshot = { state: LIVE_VOICE_OFF, nowMs: 0 };

/** What the voice starts knowing: the thread's title and the gist of its latest reply. */
function threadContext(title: string | null, threadRef: ScopedThreadRef): string | undefined {
  const reply = readLatestAssistantReply(threadRef);
  const parts = [
    title ? `Thread title: ${title}` : null,
    reply
      ? `The agent's latest reply, shortened: ${replyProse(reply.text).slice(0, CONTEXT_REPLY_CHARACTERS)}`
      : null,
  ].filter((part): part is string => part !== null);
  return parts.length > 0 ? parts.join("\n") : undefined;
}

function canUseLiveVoice(threadRef: ScopedThreadRef | null): boolean {
  if (threadRef === null || typeof RTCPeerConnection === "undefined") return false;
  const config = readEnvironment(threadRef.environmentId)?.serverConfig;
  return (
    config?.environment.capabilities.voiceLive === true &&
    readEnvironmentScope(threadRef.environmentId, AuthOrchestrationOperateScope)
  );
}

/**
 * Live voice for one thread: a GPT-Live conversation whose requests go to the thread's agent
 * through the composer's send, and which tells the agent's replies back. Switching thread or
 * leaving the composer ends it.
 */
export function useLiveVoice(input: {
  readonly ownerKey: string;
  readonly threadRef: ScopedThreadRef | null;
  readonly threadTitle: string | null;
  /** The agent is working or a send is in flight. */
  readonly busy: boolean;
  /** Sends text as a message in this thread; false when the composer cannot right now. */
  readonly sendToAgent: (text: string) => boolean;
}) {
  const sendToAgent = useStableCallback(input.sendToAgent);
  const readLatestReply = useStableCallback(() =>
    input.threadRef ? readLatestAssistantReply(input.threadRef) : null,
  );
  const startSession = useStableCallback(async (startInput: VoiceLiveStartInput) => {
    const threadRef = input.threadRef;
    if (threadRef === null) throw new Error(m(msg("No thread is open.")));
    const result = await runAtomCommand(
      appAtomRegistry,
      serverEnvironment.startVoiceLive,
      {
        environmentId: threadRef.environmentId,
        input: { ...startInput, pace: getClientSettings().liveVoicePace },
      },
      { reportFailure: false },
    );
    if (result._tag === "Success") return result.value;
    throw new Error(
      thrownErrorMessage(squashAtomCommandFailure(result), m) ??
        m(msg("Live voice could not start.")),
    );
  });
  // The thread a session started in: the composer may already show another when it ends.
  const sessionThreadRef = useRef<ScopedThreadRef | null>(null);
  const saveTranscript = useStableCallback((sessionId: string, transcript: VoiceTranscript) => {
    const threadRef = sessionThreadRef.current;
    if (threadRef === null) return;
    void runAtomCommand(
      appAtomRegistry,
      serverEnvironment.saveVoiceLiveTranscript,
      {
        environmentId: threadRef.environmentId,
        input: { threadId: threadRef.threadId, sessionId, transcript },
      },
      { reportFailure: false },
    ).then((result) => {
      if (result._tag === "Success") return;
      toastManager.add({
        type: "error",
        title: m(msg("Voice transcript not saved")),
        description: thrownErrorMessage(squashAtomCommandFailure(result), m) ?? undefined,
      });
    });
  });
  const readReplyAloud = useStableCallback((markdown: string, onEnd: () => void) =>
    speakText(
      replyProse(markdown),
      onEnd,
      undefined,
      sessionThreadRef.current?.environmentId ?? input.threadRef?.environmentId ?? null,
    ),
  );
  const [controller] = useState(
    () =>
      new LiveVoiceController({
        startSession,
        sendToAgent,
        readLatestReply,
        openMicrophone: () => requestMicrophone(""),
        saveTranscript,
        readReplyAloud,
      }),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- ends the WebRTC session when the composer moves to another thread or unmounts
  useEffect(() => {
    const owner = input.ownerKey;
    return () => controller.stopOwnedBy(owner);
  }, [controller, input.ownerKey]);

  const { state, nowMs } = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
    () => OFF_SNAPSHOT,
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the session when the thread's agent starts and finishes, so a finished reply is spoken
  useEffect(() => {
    controller.setAgentBusy(input.busy);
  }, [controller, input.busy]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a failed start or dropped connection is shown once, then live voice is off again
  useEffect(() => {
    if (state.phase !== "failed" || state.error === null) return;
    toastManager.add({
      type: "error",
      title: m(msg("Live voice stopped")),
      description: state.error,
    });
  }, [state.phase, state.error]);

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

  const captions = liveCaptions(state.transcript);

  const start = useStableCallback(() => {
    if (input.threadRef === null) return;
    sessionThreadRef.current = input.threadRef;
    void controller.start(input.ownerKey, threadContext(input.threadTitle, input.threadRef));
  });
  const stop = useStableCallback(() => controller.stop());
  const toggleMute = useStableCallback(() => controller.setMuted(!state.muted));
  // The read-aloud speed, which a standby reply plays at; the pill can step it while one plays.
  const readingSpeed = useClientSettings((settings) => settings.voiceReadingSpeed);
  const cycleReadingSpeed = useStableCallback(() => {
    const speed = nextReadingSpeed(readingSpeed);
    controller.setReadingSpeed(speed);
    void updateClientSettings({ voiceReadingSpeed: speed });
  });

  return {
    supported: canUseLiveVoice(input.threadRef),
    status,
    muted: state.muted,
    error: state.phase === "failed" ? state.error : null,
    costUsd,
    liveSeconds,
    billedTo: state.session?.billedTo.displayName ?? null,
    captions,
    standby: state.standby,
    readingAloud: state.readingAloud,
    readingSpeed,
    cycleReadingSpeed,
    start,
    stop,
    toggleMute,
  };
}
