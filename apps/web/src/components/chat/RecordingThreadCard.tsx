import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  fillRecordingFollowUpPrompt,
  type Recording,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import type { TimestampFormat } from "@t3tools/contracts/settings";
import { useGT } from "gt-react";
import { ChevronDownIcon, ChevronRightIcon, MicIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { useStableCallback } from "../../hooks/useStableCallback";
import { useThreadActions } from "../../hooks/useThreadActions";
import { m } from "../../i18n/messages";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { formatDateTimeTimestamp } from "../../timestampFormat";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";

type RecordingLoad =
  | { readonly phase: "idle" }
  | { readonly phase: "loading" }
  | { readonly phase: "loaded"; readonly recording: Recording }
  | { readonly phase: "failed"; readonly message: string };

/**
 * The recording a `recording:<id>` thread was opened for. Before the first message it offers to
 * draft the follow-up or dismiss the thread; afterwards it is one line with the transcript behind
 * a toggle. The transcript is read from the host's recordings command, never stored in the thread.
 */
export function RecordingThreadCard(props: {
  readonly threadRef: ScopedThreadRef;
  readonly recordingId: string;
  readonly threadTitle: string;
  readonly started: boolean;
  readonly canOperate: boolean;
  readonly followUpPrompt: string;
  readonly timestampFormat: TimestampFormat;
  readonly onDraftFollowUp: (prompt: string) => Promise<boolean>;
}) {
  const gt = useGT();
  const getRecording = useAtomCommand(serverEnvironment.getRecording, {
    label: "read recording",
    reportFailure: false,
  });
  const { archiveThread } = useThreadActions();
  const [load, setLoad] = useState<RecordingLoad>({ phase: "idle" });
  const [transcriptOpen, setTranscriptOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const { environmentId } = props.threadRef;
  const { recordingId } = props;
  const loadsOnOpen = !props.started && props.canOperate;

  const read = async () => {
    setLoad({ phase: "loading" });
    const result = await getRecording({ environmentId, input: { id: recordingId } });
    if (isAtomCommandInterrupted(result)) return;
    setLoad(
      result._tag === "Success"
        ? { phase: "loaded", recording: result.value }
        : {
            phase: "failed",
            message:
              thrownErrorMessage(squashAtomCommandFailure(result), m) ??
              gt("The recording could not be read."),
          },
    );
  };

  const readStable = useStableCallback(read);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- an unstarted recording thread reads its recording from the host's command when it opens
  useEffect(() => {
    if (loadsOnOpen) void readStable();
  }, [loadsOnOpen, readStable]);

  const toggleTranscript = () => {
    const next = !transcriptOpen;
    setTranscriptOpen(next);
    if (next && (load.phase === "idle" || load.phase === "failed")) void read();
  };

  const draftFollowUp = async () => {
    const recording = load.phase === "loaded" ? load.recording : null;
    const prompt = fillRecordingFollowUpPrompt(props.followUpPrompt, {
      title: recording?.title ?? props.threadTitle,
      recordedAt: recording?.recordedAt ?? gt("unknown"),
      source: recording?.source ?? gt("recording"),
      people: recording?.people ?? [],
      transcriptPath: recording?.transcriptPath ?? null,
    });
    setSending(true);
    await props.onDraftFollowUp(prompt);
    setSending(false);
  };

  const transcript =
    load.phase === "loading" ? (
      <div role="status" className="flex items-center gap-2 text-xs text-muted-foreground">
        <Spinner className="size-3" />
        {gt("Reading the recording…")}
      </div>
    ) : load.phase === "failed" ? (
      <div className="flex flex-wrap items-center gap-2">
        <p role="alert" className="text-xs text-destructive">
          {load.message}
        </p>
        <Button type="button" size="xs" variant="outline" onClick={() => void read()}>
          {gt("Retry transcript")}
        </Button>
      </div>
    ) : load.phase === "loaded" ? (
      <div className="max-h-72 overflow-y-auto rounded-lg bg-muted/40 p-3 text-xs leading-relaxed whitespace-pre-wrap text-foreground">
        {load.recording.transcript.trim() === ""
          ? gt("The transcript is empty.")
          : load.recording.transcript}
      </div>
    ) : null;

  const transcriptToggle = (label: string) => (
    <Button
      type="button"
      size="xs"
      variant="ghost-muted"
      aria-expanded={transcriptOpen}
      onClick={toggleTranscript}
    >
      {transcriptOpen ? <ChevronDownIcon aria-hidden /> : <ChevronRightIcon aria-hidden />}
      {label}
    </Button>
  );

  if (props.started) {
    return (
      <div className="chat-content-lane pt-3">
        <div className="flex min-w-0 flex-col gap-2 rounded-xl border border-border/60 bg-card px-3 py-2">
          <div className="flex min-w-0 items-center gap-2">
            <MicIcon className="size-3.5 shrink-0 text-icon-muted" aria-hidden />
            <p className="min-w-0 flex-1 truncate text-sm text-muted-foreground">
              {gt("Recording: {title}", { title: props.threadTitle })}
            </p>
            {props.canOperate
              ? transcriptToggle(transcriptOpen ? gt("Hide transcript") : gt("Open transcript"))
              : null}
          </div>
          {transcriptOpen ? transcript : null}
        </div>
      </div>
    );
  }

  const recording = load.phase === "loaded" ? load.recording : null;
  const details = recording
    ? [
        formatDateTimeTimestamp(recording.recordedAt, props.timestampFormat),
        recording.source,
        recording.people.length > 0 ? recording.people.join(", ") : null,
      ].filter((part) => part !== null)
    : [];

  return (
    <div className="chat-content-lane pt-4">
      <div className="flex min-w-0 flex-col gap-3 rounded-xl border border-border/60 bg-card p-4">
        <div className="flex min-w-0 items-start gap-2">
          <MicIcon className="mt-0.5 size-4 shrink-0 text-icon-muted" aria-hidden />
          <div className="flex min-w-0 flex-col gap-1">
            <p className="text-sm font-medium text-foreground">
              {recording?.title ?? props.threadTitle}
            </p>
            {details.length > 0 ? (
              <p className="text-xs text-muted-foreground">{details.join(" · ")}</p>
            ) : null}
            {recording?.preview && !transcriptOpen ? (
              <p className="line-clamp-2 text-xs text-muted-foreground">{recording.preview}</p>
            ) : null}
          </div>
        </div>
        {load.phase === "loading" || load.phase === "failed" || transcriptOpen ? transcript : null}
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {load.phase === "loaded"
            ? transcriptToggle(transcriptOpen ? gt("Hide transcript") : gt("Open transcript"))
            : null}
          {props.canOperate ? (
            <div className="ms-auto flex items-center gap-2">
              <Button
                type="button"
                size="xs"
                variant="ghost-muted"
                disabled={sending}
                onClick={() => void archiveThread(props.threadRef)}
              >
                {gt("Dismiss")}
              </Button>
              <Button
                type="button"
                size="xs"
                disabled={sending || load.phase === "loading"}
                onClick={() => void draftFollowUp()}
              >
                {sending ? <Spinner className="size-3" /> : null}
                {gt("Draft follow-up")}
              </Button>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
