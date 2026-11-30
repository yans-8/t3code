import type { ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { PauseIcon, PlayIcon, SquareIcon, Volume2Icon } from "lucide-react";

import {
  readingKeyForReply,
  toggleReadingReply,
  toggleReadingPause,
  useReadingPause,
} from "../../speech/readAloud";
import { replyProse } from "../../speech/voiceConversation";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

/** Reads a reply aloud, or stops it while it is the one being read. */
export function ReadAloudButton({
  threadRef,
  itemId,
  text,
  reading,
}: {
  threadRef: ScopedThreadRef;
  itemId: string;
  text: string;
  reading: boolean;
}) {
  const gt = useGT();
  const key = readingKeyForReply(threadRef, itemId);
  const paused = useReadingPause(key);
  const pauseLabel = paused ? gt("Resume reading") : gt("Pause reading");
  const label = reading ? gt("Stop reading") : gt("Read aloud");
  const Icon = reading ? SquareIcon : Volume2Icon;
  return (
    <>
      {reading && paused !== null && (
        <SharedTooltipTrigger
          label={pauseLabel}
          render={
            <Button
              type="button"
              size="xs"
              variant="ghost-muted"
              aria-label={pauseLabel}
              onClick={() => toggleReadingPause(key)}
            />
          }
        >
          {paused ? <PlayIcon className="size-3" /> : <PauseIcon className="size-3" />}
        </SharedTooltipTrigger>
      )}
      <SharedTooltipTrigger
        render={
          <Button
            type="button"
            size="xs"
            variant="ghost-muted"
            aria-label={label}
            aria-pressed={reading}
            onClick={() => toggleReadingReply(threadRef, itemId, replyProse(text))}
          />
        }
        label={label}
      >
        <Icon className="size-3" />
      </SharedTooltipTrigger>
    </>
  );
}
