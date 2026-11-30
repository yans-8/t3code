import { msg, useGT, useMessages } from "gt-react";
import { AudioLinesIcon, EllipsisIcon, VolumeXIcon } from "lucide-react";
import type { PointerEvent } from "react";

import type { VoiceConversationStatus } from "../../speech/useVoiceConversation";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { useComposerMenuProps } from "./composerEventScope";
import { useComposerMenuState } from "./useComposerMenuState";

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
  hidden?: boolean;
  onToggle(): void;
  onSkipSpeaking(): void;
}) {
  const gt = useGT();
  const m = useMessages();
  const composerMenuProps = useComposerMenuProps();
  const [open, setOpen] = useComposerMenuState(
    props.hidden || props.disabled || props.status !== "off",
  );
  if (props.status === "off") {
    const optionsLabel = gt("More voice options");
    return (
      <Menu open={open} onOpenChange={setOpen}>
        <SharedTooltipTrigger
          label={optionsLabel}
          render={
            <MenuTrigger
              render={
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost-muted"
                  aria-label={optionsLabel}
                  disabled={props.disabled ?? false}
                  className="shrink-0"
                />
              }
            >
              <EllipsisIcon aria-hidden />
            </MenuTrigger>
          }
        />
        <MenuPopup side="top" align="end" {...composerMenuProps}>
          <MenuItem onClick={props.onToggle}>
            <AudioLinesIcon aria-hidden />
            {gt("Start voice conversation")}
          </MenuItem>
        </MenuPopup>
      </Menu>
    );
  }
  const label = gt("End voice conversation");
  const status =
    props.status === "speaking" && !props.playbackStarted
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
        label={status}
        render={
          <Button
            type="button"
            size="sm"
            variant="ghost"
            aria-label={label}
            aria-pressed="true"
            data-pressed=""
            onPointerDown={keepFocus}
            onClick={props.onToggle}
            className="shrink-0"
          >
            <AudioLinesIcon />
            <span className="hidden truncate text-xs @md/composer-surface:inline">{status}</span>
          </Button>
        }
      />
      <span className="sr-only" role="status">
        {status}
      </span>
    </>
  );
}
