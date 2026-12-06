import { requireOptionalNativeModule } from "expo";

/** GPT-Live's event channel; the name is fixed by OpenAI. */
const EVENTS_CHANNEL = "oai-events";
const ICE_GATHERING_TIMEOUT_MS = 10_000;

export interface LiveVoiceConnectionEvents {
  /** The event channel opened: the session is live. */
  readonly onOpen: () => void;
  readonly onMessage: (data: unknown) => void;
  /** The peer connection failed after it was set up. */
  readonly onFailed: () => void;
}

/**
 * One WebRTC call to GPT-Live: the microphone goes out, the voice comes back and plays through
 * the phone's audio session (no player element on iOS), and events go over `oai-events`.
 */
export interface LiveVoiceConnection {
  /** The SDP offer with the microphone track and the event channel, after ICE gathering. */
  readonly offerSdp: string;
  readonly acceptAnswer: (answerSdp: string) => Promise<void>;
  readonly isOpen: () => boolean;
  readonly send: (data: string) => void;
  readonly setMicrophoneEnabled: (enabled: boolean) => void;
  readonly close: () => void;
}

export type OpenLiveVoiceConnection = (
  events: LiveVoiceConnectionEvents,
) => Promise<LiveVoiceConnection>;

const audioModule = requireOptionalNativeModule<{
  configureSpeakerVoiceChat?: () => void;
}>("T3LiveVoiceAudio");

/** Whether this build has WebRTC and the live voice audio session. */
export const hasLiveVoiceSupport = typeof audioModule?.configureSpeakerVoiceChat === "function";

/**
 * Opens the microphone and a peer connection. The library loads on first use, so the thread
 * screen does not pay for WebRTC until live voice starts.
 */
export const openLiveVoiceConnection: OpenLiveVoiceConnection = async (events) => {
  // Speakerphone voice chat with echo cancellation, applied by WebRTC when its audio starts.
  audioModule?.configureSpeakerVoiceChat?.();
  const { RTCPeerConnection, mediaDevices } = await import("react-native-webrtc");
  const microphone = await mediaDevices.getUserMedia({ audio: true, video: false });
  const peer = new RTCPeerConnection();
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    channel.close();
    peer.close();
    for (const track of microphone.getTracks()) track.stop();
    microphone.release();
  };
  for (const track of microphone.getAudioTracks()) peer.addTrack(track, microphone);
  const channel = peer.createDataChannel(EVENTS_CHANNEL);
  channel.addEventListener("open", () => {
    if (!closed) events.onOpen();
  });
  channel.addEventListener("message", (message) => {
    if (!closed) events.onMessage(message.data);
  });
  peer.addEventListener("connectionstatechange", () => {
    if (!closed && peer.connectionState === "failed") events.onFailed();
  });
  try {
    await peer.setLocalDescription(await peer.createOffer({}));
    await new Promise<void>((resolve) => {
      if (peer.iceGatheringState === "complete") {
        resolve();
        return;
      }
      const done = () => {
        clearTimeout(timer);
        peer.removeEventListener("icegatheringstatechange", check);
        resolve();
      };
      const check = () => {
        if (peer.iceGatheringState === "complete") done();
      };
      const timer = setTimeout(done, ICE_GATHERING_TIMEOUT_MS);
      peer.addEventListener("icegatheringstatechange", check);
    });
  } catch (error) {
    close();
    throw error;
  }
  return {
    offerSdp: peer.localDescription?.sdp ?? "",
    acceptAnswer: (answerSdp) => peer.setRemoteDescription({ type: "answer", sdp: answerSdp }),
    isOpen: () => !closed && channel.readyState === "open",
    send: (data) => {
      if (!closed && channel.readyState === "open") channel.send(data);
    },
    setMicrophoneEnabled: (enabled) => {
      for (const track of microphone.getAudioTracks()) track.enabled = enabled;
    },
    close,
  };
};
