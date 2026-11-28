import { useGT } from "gt-react";
import { AudioLinesIcon, VolumeXIcon } from "lucide-react";
import type { PointerEvent } from "react";

import type { VoiceConversationStatus } from "../../speech/useVoiceConversation";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

const keepFocus = (event: PointerEvent) => event.preventDefault();

export function ComposerVoiceModeButton(props: {
  status: VoiceConversationStatus;
  disabled?: boolean;
  onToggle(): void;
  onSkipSpeaking(): void;
}) {
  const gt = useGT();
  const on = props.status !== "off";
  const label = on ? gt("Turn off voice mode") : gt("Turn on voice mode");
  const status =
    props.status === "listening"
      ? gt("Voice mode is listening")
      : props.status === "working"
        ? gt("Voice mode is waiting for the agent")
        : props.status === "speaking"
          ? gt("Voice mode is reading the reply")
          : props.status === "paused"
            ? gt("Voice mode is paused. Start voice input to talk.")
            : null;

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
            size="icon-sm"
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
          </Button>
        }
      />
      <span className="sr-only" role="status">
        {status}
      </span>
    </>
  );
}
