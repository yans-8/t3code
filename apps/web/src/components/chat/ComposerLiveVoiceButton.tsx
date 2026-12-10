import { msg, useGT, useMessages } from "gt-react";
import { MicIcon, MicOffIcon, PhoneOffIcon, RadioIcon } from "lucide-react";
import type { PointerEvent } from "react";

import type { LiveCaption } from "@t3tools/client-runtime/personal/live-voice-transcript";

import { formatLiveVoiceCost, type LiveVoiceStatus } from "../../speech/liveVoice";
import { observeVisibleAnimation } from "../../lib/visibleAnimation";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

const keepFocus = (event: PointerEvent) => event.preventDefault();

const STATUS_LABEL = {
  connecting: msg({ context: "live voice status" })`Connecting…`,
  listening: msg({ context: "live voice status" })`Listening`,
  standby: msg({ context: "live voice status" })`Standby`,
  speaking: msg({ context: "live voice status" })`Speaking`,
  "agent-working": msg("Agent working"),
  ending: msg({ context: "live voice status" })`Ending…`,
};

function formatElapsed(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

/**
 * Live voice in the composer footer: one button starts it; while it runs, a pill shows what the
 * voice is doing, the time and running cost, a mute toggle and a stop button. Escape also stops it.
 */
export function ComposerLiveVoiceButton(props: {
  status: LiveVoiceStatus;
  muted: boolean;
  costUsd: number | null;
  liveSeconds: number;
  billedTo: string | null;
  /** GPT-Live paused inference after a quiet spell; speaking resumes it. */
  standby?: boolean;
  /** A reply that arrived in standby is being read aloud on the device, at `readingSpeed`. */
  readingAloud?: boolean;
  readingSpeed?: number;
  onCycleReadingSpeed?(): void;
  onStart(): void;
  onStop(): void;
  onToggleMute(): void;
}) {
  const gt = useGT();
  const m = useMessages();
  if (props.status === "off" || props.status === "failed") {
    const label = gt`Start live voice`;
    return (
      <SharedTooltipTrigger
        label={gt`Start live voice (talk with the agent, interrupt any time)`}
        render={
          <Button
            type="button"
            size="icon-sm"
            variant="ghost-muted"
            aria-label={label}
            onPointerDown={keepFocus}
            onClick={props.onStart}
            className="shrink-0"
          >
            <RadioIcon aria-hidden />
          </Button>
        }
      />
    );
  }
  const status =
    props.standby && props.status === "agent-working"
      ? `${m(STATUS_LABEL["agent-working"])} · ${m(STATUS_LABEL.standby)}`
      : props.readingAloud
        ? gt`Reading reply`
        : m(STATUS_LABEL[props.status]);
  const cost = props.costUsd === null ? null : formatLiveVoiceCost(props.costUsd);
  const detail =
    cost === null ? status : `${status} · ${formatElapsed(props.liveSeconds)} · ${cost}`;
  const stopLabel = gt`End live voice (Esc)`;
  const muteLabel = props.muted ? gt`Unmute microphone` : gt`Mute microphone`;
  return (
    <div
      className="flex shrink-0 items-center gap-0.5 rounded-md bg-accent/60 pl-2"
      data-live-voice-status={props.status}
    >
      <span
        ref={
          props.status === "speaking" || props.status === "agent-working"
            ? observeVisibleAnimation
            : undefined
        }
        aria-hidden
        className={
          props.status === "speaking"
            ? "size-2 shrink-0 motion-safe:visible-animate-pulse rounded-full bg-success"
            : props.status === "agent-working"
              ? "size-2 shrink-0 motion-safe:visible-animate-pulse rounded-full bg-warning"
              : props.status === "listening"
                ? "size-2 shrink-0 rounded-full bg-info"
                : props.status === "standby"
                  ? "size-2 shrink-0 rounded-full border border-info"
                  : "size-2 shrink-0 rounded-full bg-muted-foreground"
        }
      />
      <SharedTooltipTrigger
        label={props.billedTo ? gt`Billed to ${{ name: props.billedTo }}` : detail}
        render={
          <span className="truncate px-1 text-xs tabular-nums" role="status">
            {detail}
          </span>
        }
      />
      {props.readingAloud && props.readingSpeed !== undefined && props.onCycleReadingSpeed ? (
        <SharedTooltipTrigger
          label={gt`Reading speed (the read-aloud speed in Settings → Voice)`}
          render={
            <Button
              type="button"
              size="xs"
              variant="ghost"
              aria-label={gt`Reading speed ${{ speed: props.readingSpeed }}x`}
              onPointerDown={keepFocus}
              onClick={props.onCycleReadingSpeed}
              className="shrink-0"
            >
              {`${props.readingSpeed}x`}
            </Button>
          }
        />
      ) : null}
      <SharedTooltipTrigger
        label={muteLabel}
        render={
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            aria-label={muteLabel}
            aria-pressed={props.muted}
            disabled={props.status === "connecting" || props.status === "ending"}
            onPointerDown={keepFocus}
            onClick={props.onToggleMute}
            className="shrink-0"
          >
            {props.muted ? <MicOffIcon /> : <MicIcon />}
          </Button>
        }
      />
      <SharedTooltipTrigger
        label={stopLabel}
        render={
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            aria-label={stopLabel}
            onPointerDown={keepFocus}
            onClick={props.onStop}
            className="shrink-0"
          >
            <PhoneOffIcon />
          </Button>
        }
      />
    </div>
  );
}

/**
 * The running caption of a live voice session: the last few lines of what the person said and what
 * the voice said, as GPT-Live heard and spoke them, so a mishearing shows while it can be corrected.
 */
export function LiveVoiceCaptions(props: { captions: ReadonlyArray<LiveCaption> }) {
  const gt = useGT();
  if (props.captions.length === 0) return null;
  return (
    <div
      aria-label={gt`Live voice captions`}
      aria-live="polite"
      className="mx-3 mb-2 flex flex-col gap-0.5 rounded-lg border border-border/60 bg-muted/30 px-3 py-2 text-sm leading-snug sm:mx-4"
      data-live-voice-captions="true"
    >
      {props.captions.map((caption, index) => (
        <p
          // Lines only append or grow, and the newest few are shown.
          // oxlint-disable-next-line react/no-array-index-key -- captions have no stable id
          key={index}
          className={
            caption.speaker === "user" ? "break-words" : "break-words text-muted-foreground"
          }
        >
          <span className="me-1.5 text-xs font-medium text-muted-foreground">
            {caption.speaker === "user" ? gt`You` : gt({ context: "live voice speaker" })`Voice`}
          </span>
          {caption.text}
        </p>
      ))}
    </div>
  );
}
