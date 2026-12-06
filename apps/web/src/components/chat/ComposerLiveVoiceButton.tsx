import { msg, useGT, useMessages } from "gt-react";
import { MicIcon, MicOffIcon, PhoneOffIcon, RadioIcon } from "lucide-react";
import type { PointerEvent } from "react";

import { formatLiveVoiceCost, type LiveVoiceStatus } from "../../speech/liveVoice";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

const keepFocus = (event: PointerEvent) => event.preventDefault();

const STATUS_LABEL = {
  connecting: msg("Connecting…", { $context: "live voice status" }),
  listening: msg("Listening", { $context: "live voice status" }),
  speaking: msg("Speaking", { $context: "live voice status" }),
  "agent-working": msg("Agent working"),
  ending: msg("Ending…", { $context: "live voice status" }),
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
  disabled?: boolean;
  onStart(): void;
  onStop(): void;
  onToggleMute(): void;
}) {
  const gt = useGT();
  const m = useMessages();
  if (props.status === "off" || props.status === "failed") {
    const label = gt("Start live voice");
    return (
      <SharedTooltipTrigger
        label={gt("Start live voice (talk with the agent, interrupt any time)")}
        render={
          <Button
            type="button"
            size="icon-sm"
            variant="ghost-muted"
            aria-label={label}
            disabled={props.disabled ?? false}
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
  const status = m(STATUS_LABEL[props.status]);
  const cost = props.costUsd === null ? null : formatLiveVoiceCost(props.costUsd);
  const detail =
    cost === null ? status : `${status} · ${formatElapsed(props.liveSeconds)} · ${cost}`;
  const stopLabel = gt("End live voice (Esc)");
  const muteLabel = props.muted ? gt("Unmute microphone") : gt("Mute microphone");
  return (
    <div
      className="flex shrink-0 items-center gap-0.5 rounded-md bg-accent/60 pl-2"
      data-live-voice-status={props.status}
    >
      <span
        aria-hidden
        className={
          props.status === "speaking"
            ? "size-2 shrink-0 animate-pulse rounded-full bg-success"
            : props.status === "agent-working"
              ? "size-2 shrink-0 animate-pulse rounded-full bg-warning"
              : props.status === "listening"
                ? "size-2 shrink-0 rounded-full bg-info"
                : "size-2 shrink-0 rounded-full bg-muted-foreground"
        }
      />
      <SharedTooltipTrigger
        label={props.billedTo ? gt("Billed to {name}", { name: props.billedTo }) : detail}
        render={
          <span className="truncate px-1 text-xs tabular-nums" role="status">
            {detail}
          </span>
        }
      />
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
