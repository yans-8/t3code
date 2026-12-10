import { useGT } from "gt-react";
import { ArrowUpIcon, XIcon } from "lucide-react";
import { useLayoutEffect, useRef, type KeyboardEvent, type ReactNode, type RefObject } from "react";

import { Button } from "../ui/button";
import { Kbd } from "../ui/kbd";
import { cn } from "~/lib/utils";
import { TextFieldSpeechControls, type TextFieldSpeech } from "~/speech/useTextFieldSpeech";

export function QuickCaptureSurface({
  voice,
  text,
  onTextChange,
  textareaRef,
  speech,
  locked,
  canSend,
  retryOpen = false,
  destination,
  submitLabel,
  onSubmit,
  onClose,
  status,
  statusTone,
}: {
  readonly voice: boolean;
  readonly text: string;
  readonly onTextChange: (text: string) => void;
  readonly textareaRef: RefObject<HTMLTextAreaElement | null>;
  readonly speech: TextFieldSpeech | null;
  readonly locked: boolean;
  readonly canSend: boolean;
  readonly retryOpen?: boolean;
  readonly destination?: ReactNode;
  readonly submitLabel?: string;
  readonly onSubmit: () => void;
  readonly onClose: () => void;
  readonly status: ReactNode;
  readonly statusTone: "muted" | "error" | "success";
}) {
  const gt = useGT();
  const phase = speech?.state.phase ?? "idle";
  const dictating = phase !== "idle" && phase !== "error";
  const preview = speech?.preview;
  const hasPreview = Boolean(preview?.committed || preview?.tentative);
  const previewRef = useRef<HTMLDivElement>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps new live transcript words visible inside the fixed-height native panel
  useLayoutEffect(() => {
    if (!preview?.committed && !preview?.tentative) return;
    const element = previewRef.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [preview?.committed, preview?.tentative]);
  const ready =
    retryOpen || (!locked && canSend && phase !== "preparing" && (dictating || text.trim() !== ""));
  const mac = navigator.platform.toLowerCase().includes("mac");
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229 || event.defaultPrevented) return;
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      if (!event.repeat && ready) onSubmit();
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      if (dictating) {
        speech?.cancel();
      } else if (!locked || retryOpen) {
        onClose();
      }
    }
  };
  const placeholder =
    phase === "recording"
      ? gt`Listening…`
      : phase === "preparing"
        ? gt`Starting microphone…`
        : phase === "transcribing" || phase === "post-processing"
          ? gt`Preparing transcript…`
          : voice
            ? gt`Speak or type your message…`
            : gt`Capture a thought…`;
  return (
    <div className="flex h-dvh flex-col bg-background text-foreground" onKeyDown={onKeyDown}>
      <header className="flex min-h-12 shrink-0 items-center gap-3 border-b border-border/65 px-4">
        <h1 className="min-w-0 shrink-0 text-sm font-semibold tracking-tight">
          {voice ? gt`New conversation` : gt`Quick capture`}
        </h1>
        <div className="ms-auto flex min-w-0 flex-1 items-center justify-end gap-2">
          {destination}
        </div>
        <Button
          size="icon-sm"
          variant="ghost-muted"
          aria-label={gt`Close capture`}
          className="shrink-0"
          disabled={locked && !retryOpen}
          onClick={() => {
            if (dictating) speech?.cancel();
            onClose();
          }}
        >
          <XIcon />
        </Button>
      </header>
      <div className="relative mx-4 min-h-0 flex-1 py-3">
        <textarea
          ref={textareaRef}
          autoFocus
          value={text}
          readOnly={locked || speech?.freezesEditor === true}
          placeholder={placeholder}
          aria-label={gt`Quick capture`}
          className={cn(
            "h-full w-full min-h-0 resize-none bg-transparent text-base leading-relaxed outline-none placeholder:text-muted-foreground/80",
            hasPreview && "opacity-0",
          )}
          onChange={(event) => onTextChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || event.keyCode === 229) return;
            if (
              !voice &&
              event.key === "Enter" &&
              !event.metaKey &&
              !event.ctrlKey &&
              !event.shiftKey &&
              !event.altKey
            ) {
              event.preventDefault();
              if (!event.repeat && ready) onSubmit();
            }
          }}
        />
        {hasPreview && (
          <div
            ref={previewRef}
            role="status"
            aria-live="off"
            className="pointer-events-none absolute inset-x-0 top-3 bottom-3 overflow-y-auto whitespace-pre-wrap break-words text-base leading-relaxed"
          >
            {text && <span>{text} </span>}
            <span>{preview?.committed}</span>
            <span className="text-muted-foreground">{preview?.tentative}</span>
          </div>
        )}
      </div>
      <footer className="shrink-0 border-t border-border/65 bg-muted/15 px-4 py-2.5">
        {status && (
          <p
            role="status"
            className={cn(
              "mb-2 text-xs leading-relaxed break-words",
              statusTone === "error"
                ? "text-destructive-foreground"
                : statusTone === "success"
                  ? "text-success-foreground"
                  : "text-muted-foreground",
            )}
          >
            {status}
          </p>
        )}
        <div className="flex min-h-9 items-center gap-2">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            {speech && (
              <TextFieldSpeechControls
                speech={speech}
                disabled={locked}
                showPreview={false}
                size="default"
              />
            )}
            {phase === "recording" && speech?.shortcutLabel && (
              <span className="hidden shrink-0 items-center gap-1 text-xs text-muted-foreground min-[460px]:inline-flex">
                <Kbd>{speech.shortcutLabel}</Kbd>
                {gt`Stop`}
              </span>
            )}
            {phase === "idle" && !status && (
              <span className="min-w-0 truncate text-xs text-muted-foreground">
                {voice ? gt`Review before sending` : gt`Esc to close`}
              </span>
            )}
          </div>
          <Button size="default" disabled={!ready} onClick={onSubmit} className="shrink-0">
            <ArrowUpIcon aria-hidden className="size-4" />
            {submitLabel ?? gt`Send`}
            <span aria-hidden className="rounded border border-current/25 px-1 text-xs opacity-80">
              {voice ? (mac ? "⌘↵" : "Ctrl↵") : "↵"}
            </span>
          </Button>
        </div>
      </footer>
    </div>
  );
}
