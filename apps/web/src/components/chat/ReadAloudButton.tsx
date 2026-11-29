import type { ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { SquareIcon, Volume2Icon } from "lucide-react";

import { toggleReadingReply } from "../../speech/readAloud";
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
  const label = reading ? gt("Stop reading") : gt("Read aloud");
  const Icon = reading ? SquareIcon : Volume2Icon;
  return (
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
  );
}
