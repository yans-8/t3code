import { formatTranscriptOffset } from "@t3tools/client-runtime/personal/live-voice-transcript";
import { ChevronRightIcon, RadioIcon } from "lucide-react";
import { useGT } from "gt-react";

import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import type { TimelineRow } from "./timelineRowContext";

function formatDuration(ms: number): string {
  const seconds = Math.max(1, Math.round(ms / 1000));
  return seconds < 60 ? `${seconds}s` : `${Math.round(seconds / 60)} min`;
}

/**
 * A finished live voice session's back-and-forth, saved as a display-only note: collapsed to one
 * line, opening to every turn with its time into the session. The agent never sees it.
 */
export function VoiceTranscriptTimelineRow({
  row,
}: {
  row: Extract<TimelineRow, { kind: "voice-transcript" }>;
}) {
  const gt = useGT();
  const { transcript } = row;
  const started = new Date(transcript.startedAt);
  const startedLabel = Number.isNaN(started.getTime())
    ? null
    : started.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const summary = [
    gt("{count} lines", { count: transcript.lines.length }),
    formatDuration(transcript.durationMs),
    startedLabel,
  ]
    .filter((part): part is string => part !== null)
    .join(" · ");
  return (
    <Collapsible className="mx-1 min-w-0" data-voice-transcript="true">
      <CollapsibleTrigger className="group flex min-w-0 items-center gap-1.5 rounded-md py-0.5 text-xs text-muted-foreground hover:text-foreground">
        <ChevronRightIcon
          aria-hidden
          className="size-3.5 shrink-0 transition-transform group-data-[panel-open]:rotate-90"
        />
        <RadioIcon aria-hidden className="size-3.5 shrink-0" />
        <span className="font-medium">{gt("Voice transcript")}</span>
        <span className="truncate tabular-nums">{summary}</span>
      </CollapsibleTrigger>
      <CollapsiblePanel>
        <ol className="mt-1 ms-5 flex flex-col gap-1 border-s border-border/60 ps-3 text-sm">
          {transcript.lines.map((line, index) => (
            // oxlint-disable-next-line react/no-array-index-key -- a saved transcript never reorders
            <li key={index} className="flex min-w-0 gap-2">
              <span className="w-10 shrink-0 text-xs leading-5 text-muted-foreground tabular-nums">
                {formatTranscriptOffset(line.atMs)}
              </span>
              <span className="min-w-0 break-words">
                <span className="me-1.5 text-xs font-medium text-muted-foreground">
                  {line.speaker === "user"
                    ? gt("You")
                    : gt("Voice", { $context: "live voice speaker" })}
                </span>
                <span className={line.speaker === "voice" ? "text-muted-foreground" : undefined}>
                  {line.text}
                </span>
              </span>
            </li>
          ))}
        </ol>
      </CollapsiblePanel>
    </Collapsible>
  );
}
