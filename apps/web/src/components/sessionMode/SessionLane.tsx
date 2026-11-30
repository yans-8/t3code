import { scopeProjectRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { AuthOrchestrationOperateScope, type ScopedThreadRef } from "@t3tools/contracts";
import { shouldPreserveAssistantLineBreaks } from "@t3tools/shared/assistantInsights";
import * as DateTime from "effect/DateTime";
import { T, useGT } from "gt-react";
import { CheckIcon, ChevronDownIcon, ExternalLinkIcon, PanelTopCloseIcon } from "lucide-react";
import { useState } from "react";

import { ComposerHandleContext } from "../../composerHandleContext";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import { useClientSettings } from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import type { SideChatParentPanel } from "../../lib/sideChatPane";
import { useProject, useQuietThreadShell, useThreadVisibleTurnItems } from "../../state/entities";
import { newMessageId } from "../../lib/utils";
import { useEnvironmentScope } from "../../state/session";
import { useEnvironmentShellHasSnapshot } from "../../state/shell";
import { threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { DEFAULT_INTERACTION_MODE } from "../../types";
import { formatShortTimestamp } from "../../timestampFormat";
import { useTouchLayout } from "../../touch/touchLayout";
import { EmailEvidenceProvider } from "../chat/EmailEvidenceProvider";
import ChatMarkdown from "../ChatMarkdown";
import ChatView from "../ChatView";
import { BackgroundThreadContext } from "../chat/backgroundThread";
import { QuoteReplySourceContext } from "../chat/quoteReply";
import type { TimelineWindow } from "../chat/timelineWindow";
import { resolveNeedsYouReason } from "../Sidebar.logic";
import { useOpenThreadPage } from "../workflows/WorkflowThreadPane";
import { Button } from "../ui/button";
import { ScrollArea } from "../ui/scroll-area";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { SessionPlateTable } from "./SessionPlateTable";
import { readSessionPlate } from "./sessionPlate";
import { SessionResizeHandle } from "./SessionResizeHandle";
import { type LaneArtifactKind, pickLaneArtifact, pinnedCardSummary } from "./sessionMode.logic";

const NO_HIDDEN_ITEMS: ReadonlySet<string> = new Set();

/** The artifact a thread pins and the timeline window that leaves it out. */
function useLaneArtifact(threadRef: ScopedThreadRef | null, kind: LaneArtifactKind) {
  const artifact = pickLaneArtifact(useThreadVisibleTurnItems(threadRef), kind);
  const messageId = artifact?.messageId ?? null;
  const timelineWindow: TimelineWindow = {
    lastExchangeOnly: true,
    hiddenItemIds: messageId === null ? NO_HIDDEN_ITEMS : new Set([messageId]),
  };
  return { artifact, timelineWindow };
}

function useThreadCwd(threadRef: ScopedThreadRef): string | undefined {
  const shell = useQuietThreadShell(threadRef);
  const project = useProject(
    shell === null ? null : scopeProjectRef(threadRef.environmentId, shell.projectId),
  );
  return shell?.worktreePath ?? project?.workspaceRoot;
}

/** A pinned reply rendered like the right panel's pin, so its email cards post into its thread. */
function SessionPinnedMessage(props: {
  readonly threadRef: ScopedThreadRef;
  readonly message: NonNullable<ReturnType<typeof pickLaneArtifact>>;
  readonly className: string;
}) {
  const gt = useGT();
  const cwd = useThreadCwd(props.threadRef);
  const shell = useQuietThreadShell(props.threadRef);
  const canOperate = useEnvironmentScope(
    props.threadRef.environmentId,
    AuthOrchestrationOperateScope,
  );
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn, { reportFailure: false });
  // Card buttons post a user message into this thread, as they do in its timeline.
  const sendToThread = async (text: string) => {
    if (shell === null) throw new Error(gt("Messages from apps need a started thread."));
    const result = await startTurn({
      environmentId: props.threadRef.environmentId,
      input: {
        threadId: props.threadRef.threadId,
        message: { messageId: newMessageId(), role: "user", text, attachments: [] },
        runtimeMode: shell.runtimeMode,
        interactionMode: DEFAULT_INTERACTION_MODE,
        dispatchMode: "queue",
      },
    });
    if (result._tag === "Failure") {
      const error = squashAtomCommandFailure(result);
      throw error instanceof Error ? error : new Error(gt("Could not send the app's message."));
    }
  };
  return (
    <div
      className={props.className}
      data-quote-reply-source="true"
      data-assistant-citation-source={props.message.messageId ?? undefined}
      data-assistant-citation-environment={props.threadRef.environmentId}
      data-assistant-citation-thread={props.threadRef.threadId}
    >
      <EmailEvidenceProvider threadRef={props.threadRef}>
        <QuoteReplySourceContext value>
          <ChatMarkdown
            text={props.message.text}
            renderInsights
            cwd={cwd}
            threadRef={props.threadRef}
            isStreaming={props.message.streaming}
            streamingId={`session-pin:${props.message.id}`}
            lineBreaks={shouldPreserveAssistantLineBreaks(props.message.text)}
            onEmailAction={canOperate ? sendToThread : undefined}
          />
        </QuoteReplySourceContext>
      </EmailEvidenceProvider>
    </div>
  );
}

/** The thread's own chat, embedded as side chats are; tool diffs and commands open the thread. */
export function EmbeddedSessionChat(props: {
  readonly threadRef: ScopedThreadRef;
  readonly timelineWindow?: TimelineWindow;
  readonly reviewTarget?:
    | import("../ThreadNotificationCoordinator.logic").ThreadNotificationTarget
    | undefined;
}) {
  const gt = useGT();
  const openThreadPage = useOpenThreadPage();
  const shell = useQuietThreadShell(props.threadRef);
  const snapshotLoaded = useEnvironmentShellHasSnapshot(props.threadRef.environmentId);
  const openFull = () => openThreadPage(props.threadRef);
  const panel: SideChatParentPanel = {
    hostRef: props.threadRef,
    openToolDiff: openFull,
    runShellCommand: openFull,
  };
  if (shell === null) {
    return (
      <p className="min-w-0 flex-1 p-3 text-xs text-muted-foreground" role="status">
        {snapshotLoaded ? gt("This thread is no longer there.") : gt("Loading the thread…")}
      </p>
    );
  }
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <BackgroundThreadContext value>
        <ComposerHandleContext value={null}>
          <ChatView
            environmentId={props.threadRef.environmentId}
            threadId={props.threadRef.threadId}
            routeKind="server"
            embedded={panel}
            receiveThreadNotifications
            reviewTarget={props.reviewTarget}
            {...(props.timelineWindow ? { timelineWindow: props.timelineWindow } : {})}
          />
        </ComposerHandleContext>
      </BackgroundThreadContext>
    </div>
  );
}

/** The coordinator: the plate pinned on top, then its last exchange and composer. */
export function SessionCoordinator(props: {
  readonly threadRef: ScopedThreadRef;
  readonly active?: boolean;
  readonly view?: "general" | "plate";
  readonly resizeStorageKey?: string | undefined;
  /** Its size and edge: a column beside the lanes, or the whole phone sheet. */
  readonly className: string;
}) {
  const gt = useGT();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const { artifact, timelineWindow } = useLaneArtifact(
    props.view === "general" ? null : props.threadRef,
    "plate",
  );
  const plate = artifact && readSessionPlate(artifact.text);
  const postedAt =
    artifact === null
      ? null
      : formatShortTimestamp(
          DateTime.formatIso(artifact.completedAt ?? artifact.updatedAt),
          timestampFormat,
        );
  return (
    // The attribute is how the embedded chat knows the keyboard is meant for it.
    <aside
      data-side-chat-pane={props.threadRef.threadId}
      data-session-pane={scopedThreadKey(props.threadRef)}
      tabIndex={-1}
      aria-label={props.view === "plate" ? gt("Plate") : gt("Coordinator")}
      className={cn("flex min-h-0 flex-col", props.className)}
    >
      {props.view === "general" ? (
        <EmbeddedSessionChat threadRef={props.threadRef} />
      ) : (
        <div
          className={cn(
            "scrollbar-gutter-both flex min-h-0 flex-col",
            props.view === "plate" ? "flex-1 overflow-y-auto" : "max-h-[55%] shrink-0 border-b",
          )}
        >
          <div
            className={cn(
              "flex h-8 shrink-0 items-center gap-2 px-3 text-xs text-muted-foreground",
              props.view === "plate" && "mx-auto w-full max-w-4xl",
              props.active && "bg-accent text-accent-foreground",
            )}
          >
            <span className="font-medium text-foreground">
              <T>Plate</T>
            </span>
            {postedAt ? <span>{postedAt}</span> : null}
          </div>
          {artifact === null ? (
            <p className="px-3 pb-3 text-xs text-muted-foreground">
              <T>The plate appears when the coordinator publishes a task list.</T>
            </p>
          ) : plate ? (
            <div className="mx-auto w-full max-w-4xl px-3 pb-3">
              <SessionPlateTable plate={plate} coordinator={props.threadRef} />
            </div>
          ) : (
            <SessionPinnedMessage
              threadRef={props.threadRef}
              message={artifact}
              className={cn(
                "px-3 pb-3",
                props.view === "plate"
                  ? "mx-auto w-full max-w-4xl"
                  : "min-h-0 flex-1 overflow-y-auto",
              )}
            />
          )}
        </div>
      )}
      {props.view === undefined ? (
        <>
          <SessionResizeHandle
            horizontal
            label={gt("Resize plate and conversation")}
            minBefore={80}
            minAfter={160}
            storageKey={props.resizeStorageKey}
          />
          <EmbeddedSessionChat threadRef={props.threadRef} timelineWindow={timelineWindow} />
        </>
      ) : null}
    </aside>
  );
}

/** One item's thread: its artifact pinned on top, then its last exchange and composer. */
export function SessionLane(props: {
  readonly threadRef: ScopedThreadRef;
  readonly onDone: () => void;
  readonly onHide?: () => void;
  readonly active?: boolean;
  readonly resizeStorageKey?: string | undefined;
  /** Its size: a column sharing the row, or a whole phone page. */
  readonly className: string;
}) {
  const gt = useGT();
  const { touch, phone } = useTouchLayout();
  const wide = useMediaQuery({ min: 1200 }) && !phone;
  const openThreadPage = useOpenThreadPage();
  const shell = useQuietThreadShell(props.threadRef);
  const { artifact, timelineWindow } = useLaneArtifact(props.threadRef, "item");
  const needsYou = shell !== null && resolveNeedsYouReason(shell) !== null;
  // On a phone the pinned card folds into the header line, to give the conversation room.
  const [pinCollapsed, setPinCollapsed] = useState(false);
  const collapsible = phone && artifact !== null;
  const collapsed = collapsible && pinCollapsed;
  const title = shell?.title ?? gt("Loading the thread…");
  const summary = collapsed && artifact !== null ? pinnedCardSummary(artifact.text) : null;
  const heading = (
    <h2 className="min-w-0 flex-1 truncate text-start text-xs font-medium">
      {title}
      {summary === null ? null : (
        <span className="font-normal text-muted-foreground"> · {summary}</span>
      )}
    </h2>
  );
  return (
    <section
      data-side-chat-pane={props.threadRef.threadId}
      data-session-pane={scopedThreadKey(props.threadRef)}
      tabIndex={-1}
      aria-label={shell?.title ?? gt("Lane")}
      className={cn("flex min-h-0 min-w-0 flex-col", props.className)}
    >
      <div
        className={cn(
          "flex shrink-0 items-center gap-1 border-b pe-1",
          touch ? "h-11" : "h-9 ps-3",
          touch && !collapsible && "ps-3",
          props.active && "bg-accent text-accent-foreground",
        )}
      >
        {needsYou && !collapsible ? (
          <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-primary" />
        ) : null}
        {collapsible ? (
          <button
            type="button"
            aria-expanded={!collapsed}
            aria-label={collapsed ? gt("Show the pinned card") : gt("Fold the pinned card")}
            onClick={() => setPinCollapsed((value) => !value)}
            className="flex h-11 min-w-0 flex-1 items-center gap-1.5 ps-3 focus-visible:outline-2 focus-visible:outline-ring"
          >
            <ChevronDownIcon
              aria-hidden
              className={cn(
                "size-4 shrink-0 text-muted-foreground transition-transform",
                collapsed && "-rotate-90",
              )}
            />
            {needsYou ? (
              <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-primary" />
            ) : null}
            {heading}
          </button>
        ) : (
          heading
        )}
        <SharedTooltipTrigger
          render={
            <Button
              variant="ghost"
              size={touch ? "icon-xl" : "icon-xs"}
              className={touch ? "sm:size-11" : undefined}
              aria-label={gt("Open thread")}
              onClick={() => openThreadPage(props.threadRef)}
            >
              <ExternalLinkIcon />
            </Button>
          }
          label={gt("Open thread")}
          side="bottom"
        />
        {props.onHide ? (
          <SharedTooltipTrigger
            label={gt("Hide lane")}
            render={
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={gt("Hide lane")}
                onClick={props.onHide}
              >
                <PanelTopCloseIcon />
              </Button>
            }
          />
        ) : null}
        <Button
          variant="ghost"
          size={touch ? "sm-touch" : "xs"}
          className={touch ? "sm:h-11" : undefined}
          disabled={shell === null}
          onClick={props.onDone}
        >
          <CheckIcon />
          <T>Finish</T>
        </Button>
      </div>
      <div className={cn("flex min-h-0 min-w-0 flex-1", wide ? "flex-row" : "flex-col")}>
        {artifact === null || collapsed ? null : (
          <>
            <div
              className={cn(
                "flex min-h-0 min-w-0 shrink-0 flex-col",
                wide
                  ? "basis-3/5 max-w-[calc(100%_-_324px)]"
                  : phone
                    ? "max-h-[40dvh]"
                    : "max-h-[50%]",
              )}
            >
              <ScrollArea className="flex h-auto flex-auto flex-col">
                <div className="chat-composer-lane py-3">
                  <SessionPinnedMessage
                    threadRef={props.threadRef}
                    message={artifact}
                    className="chat-content-lane overflow-x-clip"
                  />
                </div>
              </ScrollArea>
            </div>
            <SessionResizeHandle
              key={wide ? "columns" : "stacked"}
              horizontal={!wide}
              label={gt("Resize pinned item and conversation")}
              minBefore={wide ? 320 : 80}
              minAfter={wide ? 320 : 160}
              storageKey={
                wide && props.resizeStorageKey
                  ? `${props.resizeStorageKey}:columns`
                  : props.resizeStorageKey
              }
            />
          </>
        )}
        <EmbeddedSessionChat threadRef={props.threadRef} timelineWindow={timelineWindow} />
      </div>
    </section>
  );
}
