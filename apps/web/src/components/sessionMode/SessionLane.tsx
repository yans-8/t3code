import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { AuthOrchestrationOperateScope, type ScopedThreadRef } from "@t3tools/contracts";
import { shouldPreserveAssistantLineBreaks } from "@t3tools/shared/assistantInsights";
import * as DateTime from "effect/DateTime";
import { T, useGT } from "gt-react";
import { CheckIcon, ExternalLinkIcon } from "lucide-react";

import { ComposerHandleContext } from "../../composerHandleContext";
import { useClientSettings } from "../../hooks/useSettings";
import type { SideChatParentPanel } from "../../lib/sideChatPane";
import { useProject, useQuietThreadShell, useThreadVisibleTurnItems } from "../../state/entities";
import { newMessageId } from "../../lib/utils";
import { useEnvironmentScope } from "../../state/session";
import { useEnvironmentShellHasSnapshot } from "../../state/shell";
import { threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { DEFAULT_INTERACTION_MODE } from "../../types";
import { formatShortTimestamp } from "../../timestampFormat";
import ChatMarkdown from "../ChatMarkdown";
import ChatView from "../ChatView";
import { BackgroundThreadContext } from "../chat/backgroundThread";
import { QuoteReplySourceContext } from "../chat/quoteReply";
import type { TimelineWindow } from "../chat/timelineWindow";
import { resolveNeedsYouReason } from "../Sidebar.logic";
import { useOpenThreadPage } from "../workflows/WorkflowThreadPane";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { type LaneArtifactKind, pickLaneArtifact } from "./sessionMode.logic";

const NO_HIDDEN_ITEMS: ReadonlySet<string> = new Set();

/** The artifact a thread pins and the timeline window that leaves it out. */
function useLaneArtifact(threadRef: ScopedThreadRef, kind: LaneArtifactKind) {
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
    <div className={props.className} data-quote-reply-source="true">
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
    </div>
  );
}

/** The thread's own chat, embedded as side chats are; tool diffs and commands open the thread. */
function EmbeddedSessionChat(props: {
  readonly threadRef: ScopedThreadRef;
  readonly timelineWindow: TimelineWindow;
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
      <p className="p-3 text-xs text-muted-foreground" role="status">
        {snapshotLoaded ? gt("This thread is no longer there.") : gt("Loading the thread…")}
      </p>
    );
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <BackgroundThreadContext value>
        <ComposerHandleContext value={null}>
          <ChatView
            environmentId={props.threadRef.environmentId}
            threadId={props.threadRef.threadId}
            routeKind="server"
            embedded={panel}
            timelineWindow={props.timelineWindow}
          />
        </ComposerHandleContext>
      </BackgroundThreadContext>
    </div>
  );
}

/** The coordinator: the plate pinned on top, then its last exchange and composer. */
export function SessionCoordinator(props: { readonly threadRef: ScopedThreadRef }) {
  const gt = useGT();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const { artifact, timelineWindow } = useLaneArtifact(props.threadRef, "plate");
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
      aria-label={gt("Coordinator")}
      className="flex min-h-0 w-[360px] shrink-0 flex-col border-e"
    >
      <div className="flex max-h-[55%] shrink-0 flex-col border-b">
        <div className="flex h-8 shrink-0 items-center gap-2 px-3 text-muted-foreground text-xs">
          <span className="font-medium text-foreground">
            <T>Plate</T>
          </span>
          {postedAt ? <span>{postedAt}</span> : null}
        </div>
        {artifact === null ? (
          <p className="px-3 pb-3 text-xs text-muted-foreground">
            <T>The plate shows here when the coordinator posts a table.</T>
          </p>
        ) : (
          <SessionPinnedMessage
            threadRef={props.threadRef}
            message={artifact}
            className="min-h-0 flex-1 overflow-y-auto px-3 pb-3"
          />
        )}
      </div>
      <EmbeddedSessionChat threadRef={props.threadRef} timelineWindow={timelineWindow} />
    </aside>
  );
}

/** One item's thread: its artifact pinned on top, then its last exchange and composer. */
export function SessionLane(props: {
  readonly threadRef: ScopedThreadRef;
  readonly onDone: () => void;
}) {
  const gt = useGT();
  const openThreadPage = useOpenThreadPage();
  const shell = useQuietThreadShell(props.threadRef);
  const { artifact, timelineWindow } = useLaneArtifact(props.threadRef, "item");
  const needsYou = shell !== null && resolveNeedsYouReason(shell) !== null;
  return (
    <section
      data-side-chat-pane={props.threadRef.threadId}
      aria-label={shell?.title ?? gt("Lane")}
      className="flex min-h-0 min-w-0 flex-1 basis-0 flex-col border-e last:border-e-0"
    >
      <div className="flex h-9 shrink-0 items-center gap-1 border-b pe-1 ps-3">
        {needsYou ? (
          <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-primary" />
        ) : null}
        <h2 className="min-w-0 flex-1 truncate text-xs font-medium">
          {shell?.title ?? gt("Loading the thread…")}
        </h2>
        <SharedTooltipTrigger
          render={
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={gt("Open thread")}
              onClick={() => openThreadPage(props.threadRef)}
            >
              <ExternalLinkIcon />
            </Button>
          }
          label={gt("Open thread")}
          side="bottom"
        />
        <Button variant="ghost" size="xs" disabled={shell === null} onClick={props.onDone}>
          <CheckIcon />
          <T>Done</T>
        </Button>
      </div>
      {artifact === null ? null : (
        <SessionPinnedMessage
          threadRef={props.threadRef}
          message={artifact}
          className="max-h-[50%] shrink-0 overflow-y-auto border-b px-4 py-3"
        />
      )}
      <EmbeddedSessionChat threadRef={props.threadRef} timelineWindow={timelineWindow} />
    </section>
  );
}
