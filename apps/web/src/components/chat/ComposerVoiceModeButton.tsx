import { msg, useGT, useMessages } from "gt-react";
import { AudioLinesIcon, VolumeXIcon } from "lucide-react";
import type { PointerEvent } from "react";

import type { VoiceConversationStatus } from "../../speech/useVoiceConversation";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

const keepFocus = (event: PointerEvent) => event.preventDefault();

const STATUS_LABEL = {
  "opening-mic": msg("Opening microphone…"),
  listening: msg("Listening", { $context: "voice conversation status" }),
  transcribing: msg("Transcribing…"),
  working: msg("Waiting for reply"),
  speaking: msg("Reading reply"),
  paused: msg("Voice paused"),
};

export function ComposerVoiceModeButton(props: {
  status: VoiceConversationStatus;
  playbackStarted: boolean;
  disabled?: boolean;
  onToggle(): void;
  onSkipSpeaking(): void;
}) {
  const gt = useGT();
  const m = useMessages();
  const on = props.status !== "off";
  const label = on ? gt("End voice conversation") : gt("Start voice conversation");
  const status =
    props.status === "off"
      ? null
      : props.status === "speaking" && !props.playbackStarted
        ? gt("Preparing audio…")
        : m(STATUS_LABEL[props.status]);

  return (
    <>
      {props.status === "speaking" ? (
        <SharedTooltipTrigger
          label={gt("Stop reading the reply")}
          render={
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              aria-label={gt("Stop reading the reply")}
              onPointerDown={keepFocus}
              onClick={props.onSkipSpeaking}
              className="shrink-0"
            >
              <VolumeXIcon />
            </Button>
          }
        />
      ) : null}
      <SharedTooltipTrigger
        label={status ?? label}
        render={
          <Button
            type="button"
            size={on ? "sm" : "icon-sm"}
            variant="ghost"
            aria-label={label}
            aria-pressed={on}
            data-pressed={on ? "" : undefined}
            disabled={!on && props.disabled}
            onPointerDown={keepFocus}
            onClick={props.onToggle}
            className="shrink-0"
          >
            <AudioLinesIcon />
            {status ? (
              <span className="hidden truncate text-xs @md/composer-surface:inline">{status}</span>
            ) : null}
          </Button>
        }
      />
      <span className="sr-only" role="status">
        {status}
      </span>
    </>
  );
}
