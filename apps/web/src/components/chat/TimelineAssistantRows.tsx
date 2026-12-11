import { shouldPreserveAssistantLineBreaks } from "@t3tools/shared/assistantInsights";
import {
  MessageId,
  type ResponseContextRecord,
  type ScopedThreadRef,
  type TurnItemId,
} from "@t3tools/contracts";
import { canForkProjectedAssistantItem } from "@t3tools/client-runtime/state/thread-workflows";
import { agentWorkingDirectories } from "@t3tools/client-runtime/workspace-basename-lookup";
import { T, useGT, useMessages } from "gt-react";
import { use, useState } from "react";
import { type ChatMessage } from "../../types";
import ChatMarkdown from "../ChatMarkdown";
import { GitForkIcon, MailIcon, ReplyIcon } from "lucide-react";
import { captureAssistantMessageOpening } from "~/lib/assistantTextSelection";
import { responseContextRecord } from "~/lib/composerContextRecords";
import { Button } from "../ui/button";
import { ProposedPlanCard } from "./ProposedPlanCard";
import { AssistantReplyCards } from "./ReplyCards";
import { HtmlRenderFrame } from "./HtmlRenderFrame";
import { McpAppFrame } from "./McpAppFrame";
import { readResponseSubagents, useAssistantMessageText } from "../../state/entities";
import { MessageCopyButton } from "./MessageCopyButton";
import { ReplyAnswerButtons } from "./ReplyAnswerButtons";
import { PinToSideButton } from "./PinToSideButton";
import { ReadAloudButton } from "./ReadAloudButton";
import { useClientSettings } from "../../hooks/useSettings";
import { useStreamingDisplayText } from "../../hooks/useStreamingDisplayText";
import { readingKeyForReply, useIsReading } from "../../speech/readAloud";
import { canSpeakReplies } from "../../speech/replySpeech";
import { AssistantCitationSource } from "./AssistantCitationSource";
import { resolveAssistantMessageCopyState } from "./MessagesTimeline.logic";
import { cn } from "~/lib/utils";
import { formatChatTimestampTooltip, formatDayAwareTimestamp } from "../../timestampFormat";
import { readThreadTurnItems } from "../../state/entities";
import { useV2ItemSupport } from "../../state/v2ItemSupport";
import { TimelineRowCtx, TimelineRowActivityCtx, type TimelineRow } from "./timelineRowContext";
import { MESSAGE_HEADING_LEVEL, MessageAuthorHeading } from "./TimelineRowParts";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { MessageFavoriteButton } from "./MessageFavoriteButton";
import { formatEmailReceiptTime, SuperhumanReceipts } from "./EmailSendOutcome";
import { messageFavoritesKey, useIsMessageFavorite } from "./messageFavorites";

export function AssistantTimelineRow({
  row,
  isLatestAssistantRow = false,
}: {
  row: Extract<TimelineRow, { kind: "message" }>;
  isLatestAssistantRow?: boolean;
}) {
  const ctx = use(TimelineRowCtx);
  const gt = useGT();
  // The timeline holds a streaming message's row while only its text grows.
  const liveText = useAssistantMessageText(
    row.message.streaming ? ctx.threadRef : null,
    row.projectedItem?.item.id,
  );
  const text = liveText ?? row.message.text;
  const displayText = useStreamingDisplayText(text, Boolean(row.message.streaming));
  const messageText =
    !row.message.streaming && !row.suppressEmptyResponse && text.trim().length === 0
      ? gt`(empty response)`
      : displayText;

  return (
    <>
      <div className="relative min-w-0 px-1 py-0.5">
        <MessageAuthorHeading>T3 Code</MessageAuthorHeading>
        <div data-thread-find-text="true">
          <AssistantCitationSource
            messageId={row.message.id}
            {...(ctx.threadRef ? { threadRef: ctx.threadRef } : {})}
            itemKey={row.id}
            request={ctx.citationRequest}
            listRef={ctx.listRef}
          >
            <ChatMarkdown
              text={messageText}
              className="assistant-reply-markdown"
              renderInsights
              previewMarkdownFences
              cwd={ctx.markdownCwd}
              agentDirectories={() =>
                ctx.threadRef && row.projectedItem
                  ? agentWorkingDirectories(readThreadTurnItems(ctx.threadRef), row.projectedItem)
                  : []
              }
              threadRef={ctx.threadRef ?? undefined}
              isStreaming={Boolean(row.message.streaming)}
              streamingId={row.message.id}
              lineBreaks={shouldPreserveAssistantLineBreaks(messageText)}
              skills={ctx.skills}
              headingLevelOffset={MESSAGE_HEADING_LEVEL}
              onUseArtifactTemplate={ctx.onUseArtifactTemplate}
              onRunShellCommand={ctx.onRunShellCommand}
              onEmailAction={ctx.canOperateThread ? ctx.onSendAppMessage : undefined}
              onImageExpand={ctx.onImageExpand}
            />
          </AssistantCitationSource>
        </div>
        {row.message.streaming ? null : (
          <AssistantReplyCards
            text={text}
            runId={row.message.runId ?? null}
            lastOfRun={row.showAssistantMeta}
          />
        )}
        {isLatestAssistantRow &&
        ctx.threadRef &&
        ctx.canOperateThread &&
        !row.message.streaming &&
        row.projectedItem?.item.type === "assistant_message" ? (
          <ReplyAnswerButtons
            threadRef={ctx.threadRef}
            itemId={row.projectedItem.item.id}
            text={text}
          />
        ) : null}
        {!row.showAssistantMeta &&
        !row.assistantMetaBelow &&
        row.projectedItem?.item.status === "interrupted" ? (
          <div className="mt-1.5 flex">
            <AssistantStatusBadge status="interrupted" />
          </div>
        ) : null}
        {row.showAssistantMeta ? (
          <AssistantMessageMeta
            className="mt-1.5"
            projectedItem={row.projectedItem}
            message={row.message}
            showCopyButton={row.showAssistantCopyButton}
            copyStreaming={row.assistantCopyStreaming}
          />
        ) : null}
      </div>
    </>
  );
}

/** Text an agent sent with `send_to_user`, shown as its own words. */
export function SentMessageTimelineRow({
  row,
}: {
  row: Extract<TimelineRow, { kind: "sent-message" }>;
}) {
  const ctx = use(TimelineRowCtx);

  return (
    <div className="min-w-0 px-1 py-0.5">
      <MessageAuthorHeading>T3 Code</MessageAuthorHeading>
      {/* Sent messages have no message id; citations name their turn item instead. */}
      <AssistantCitationSource
        messageId={MessageId.make(row.id)}
        {...(ctx.threadRef ? { threadRef: ctx.threadRef } : {})}
        itemKey={row.id}
        request={ctx.citationRequest}
        listRef={ctx.listRef}
      >
        <ChatMarkdown
          text={row.text}
          className="assistant-reply-markdown"
          previewMarkdownFences
          cwd={ctx.markdownCwd}
          threadRef={ctx.threadRef ?? undefined}
          lineBreaks={shouldPreserveAssistantLineBreaks(row.text)}
          skills={ctx.skills}
          headingLevelOffset={MESSAGE_HEADING_LEVEL}
          onUseArtifactTemplate={ctx.onUseArtifactTemplate}
          onRunShellCommand={ctx.onRunShellCommand}
          onEmailAction={ctx.canOperateThread ? ctx.onSendAppMessage : undefined}
          onImageExpand={ctx.onImageExpand}
        />
      </AssistantCitationSource>
    </div>
  );
}

function AssistantForkButton({
  projectedItem,
}: {
  readonly projectedItem: NonNullable<Extract<TimelineRow, { kind: "message" }>["projectedItem"]>;
}) {
  const ctx = use(TimelineRowCtx);
  const gt = useGT();
  const [busy, setBusy] = useState(false);
  const support = useV2ItemSupport({
    environmentId: ctx.activeThreadEnvironmentId,
    sourceThreadId: projectedItem.sourceThreadId,
    sourceItemId: projectedItem.sourceItemId,
  });
  const canFork = canForkProjectedAssistantItem({
    projectedItem,
    capabilities: support.providerSession?.capabilities,
  });

  const onForkFromRun = ctx.onForkFromRun;
  if (!canFork || onForkFromRun === undefined || projectedItem.item.runId === null) return null;
  const runId = projectedItem.item.runId;

  return (
    <SharedTooltipTrigger
      render={
        <Button
          type="button"
          size="xs"
          variant="ghost"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            void onForkFromRun({ sourceThreadId: projectedItem.sourceThreadId, runId }).finally(
              () => setBusy(false),
            );
          }}
          aria-label={gt`Fork from this response`}
        />
      }
      label={
        <>
          <T>Fork from this response</T>
        </>
      }
    >
      <GitForkIcon className={cn("size-3", busy && "motion-safe:animate-pulse")} />
    </SharedTooltipTrigger>
  );
}

export function AssistantMetaTimelineRow({
  row,
}: {
  row: Extract<TimelineRow, { kind: "assistant-meta" }>;
}) {
  return (
    <div className="px-1">
      <AssistantMessageMeta
        className="mt-0.5"
        projectedItem={row.projectedItem}
        message={row.message}
        showCopyButton={row.showAssistantCopyButton}
        copyStreaming={row.assistantCopyStreaming}
        alwaysVisible
      />
    </div>
  );
}

function AssistantMessageMeta({
  className,
  projectedItem,
  message,
  showCopyButton,
  copyStreaming,
  alwaysVisible = false,
}: {
  className?: string;
  projectedItem?: Extract<TimelineRow, { kind: "message" }>["projectedItem"];
  message: ChatMessage;
  showCopyButton: boolean;
  copyStreaming: boolean;
  alwaysVisible?: boolean;
}) {
  const ctx = use(TimelineRowCtx);
  const m = useMessages();
  const favoritesKey = messageFavoritesKey(ctx.threadRef);
  const starred = useIsMessageFavorite(favoritesKey, message.id);
  const readAloudButton = useClientSettings((settings) => settings.readAloudButton);
  const readAloudItemId =
    readAloudButton &&
    ctx.threadRef &&
    projectedItem?.item.type === "assistant_message" &&
    !message.streaming &&
    message.text.trim() &&
    canSpeakReplies()
      ? projectedItem.item.id
      : null;
  const reading = useIsReading(
    ctx.threadRef && readAloudItemId !== null
      ? readingKeyForReply(ctx.threadRef, readAloudItemId)
      : null,
  );

  return (
    <div
      className={cn(
        "flex items-center gap-2 text-xs tabular-nums transition-opacity duration-200",
        alwaysVisible || starred || reading
          ? "opacity-100"
          : "opacity-0 pointer-coarse:opacity-100 focus-within:opacity-100 group-hover/assistant:opacity-100",
        className,
      )}
    >
      {projectedItem && projectedItem.item.status !== "completed" ? (
        <AssistantStatusBadge status={projectedItem.item.status} />
      ) : null}
      <AssistantCopyButton
        message={message}
        showCopyButton={showCopyButton}
        streaming={copyStreaming}
      />
      {projectedItem?.item.type === "assistant_message" ? (
        <AssistantForkButton projectedItem={projectedItem} />
      ) : null}
      {projectedItem?.item.type === "assistant_message" &&
      ctx.threadRef &&
      ctx.onReplyToResponse ? (
        <PinToSideButton threadRef={ctx.threadRef} itemId={projectedItem.item.id} />
      ) : null}
      {!message.streaming && projectedItem ? (
        <AssistantReplyButton message={message} itemId={projectedItem.sourceItemId} />
      ) : null}
      {ctx.threadRef && readAloudItemId !== null ? (
        <ReadAloudButton
          threadRef={ctx.threadRef}
          itemId={readAloudItemId}
          text={message.text}
          reading={reading}
        />
      ) : null}
      {!message.streaming && favoritesKey !== null ? (
        <MessageFavoriteButton
          favoritesKey={favoritesKey}
          messageId={message.id}
          starred={starred}
        />
      ) : null}
      {!message.streaming && (
        <SharedTooltipTrigger
          render={<p className="text-muted-foreground text-xs tabular-nums" />}
          label={formatChatTimestampTooltip(message.updatedAt, ctx.timestampFormat, m)}
        >
          {formatDayAwareTimestamp(message.updatedAt, ctx.timestampFormat, undefined, undefined, m)}
        </SharedTooltipTrigger>
      )}
    </div>
  );
}

/** Attaches a reply to the composer as a response reference, as its Reply button does. */
function replyToAssistantMessage(input: {
  readonly threadRef: ScopedThreadRef;
  readonly onReplyToResponse: (response: ResponseContextRecord) => boolean;
  readonly message: ChatMessage;
  readonly itemId: TurnItemId;
}): boolean {
  const { threadRef, message, itemId } = input;
  // The meta row can sit below trailing tool rows, so the message may be virtualized away.
  const source = [
    ...document.querySelectorAll<HTMLElement>("[data-assistant-citation-source]"),
  ].find(
    (element) =>
      element.dataset.assistantCitationSource === message.id &&
      element.dataset.assistantCitationThread === threadRef.threadId &&
      element.dataset.assistantCitationEnvironment === threadRef.environmentId,
  );
  const opening = captureAssistantMessageOpening(source ?? null, message.text);
  if (!opening) return false;
  return input.onReplyToResponse(
    responseContextRecord({
      citation: { version: 1, ...threadRef, messageId: message.id, ...opening },
      itemId,
      subagents: readResponseSubagents(threadRef, itemId),
    }),
  );
}

function AssistantReplyButton({ message, itemId }: { message: ChatMessage; itemId: TurnItemId }) {
  const ctx = use(TimelineRowCtx);
  const gt = useGT();
  const { threadRef, onReplyToResponse } = ctx;
  if (!threadRef || !onReplyToResponse || !message.text.trim()) return null;

  const reply = () => {
    replyToAssistantMessage({ threadRef, onReplyToResponse, message, itemId });
  };

  return (
    <SharedTooltipTrigger
      render={
        <Button
          type="button"
          size="xs"
          variant="ghost-muted"
          onClick={reply}
          aria-label={gt`Reply to this response`}
        />
      }
      label={
        <>
          <T>Reply to this response</T>
        </>
      }
    >
      <ReplyIcon className="size-3" />
    </SharedTooltipTrigger>
  );
}

function AssistantStatusBadge({ status }: { status: string }) {
  return (
    <span className="rounded-full border border-border/70 px-1.5 py-0.5 font-mono text-3xs text-muted-foreground">
      {status}
    </span>
  );
}

function AssistantCopyButton({
  message,
  showCopyButton,
  streaming,
}: {
  message: ChatMessage;
  showCopyButton: boolean;
  streaming: boolean;
}) {
  const assistantCopyState = resolveAssistantMessageCopyState({
    text: message.text ?? null,
    showCopyButton,
    streaming,
  });

  if (!assistantCopyState.visible) {
    return null;
  }

  return <MessageCopyButton text={assistantCopyState.text ?? ""} variant="ghost" />;
}

export function ProposedPlanTimelineRow({
  row,
}: {
  row: Extract<TimelineRow, { kind: "proposed-plan" }>;
}) {
  const ctx = use(TimelineRowCtx);

  return (
    <div className="min-w-0 px-1 py-0.5">
      <ProposedPlanCard
        planMarkdown={row.proposedPlan.planMarkdown}
        environmentId={ctx.activeThreadEnvironmentId}
        threadRef={ctx.threadRef ?? undefined}
        cwd={ctx.markdownCwd}
        workspaceRoot={ctx.workspaceRoot}
        findActive={ctx.findActive}
        citationSource={{
          messageId: MessageId.make(row.id),
          ...(ctx.threadRef ? { threadRef: ctx.threadRef } : {}),
          itemKey: row.id,
          request: ctx.citationRequest,
          listRef: ctx.listRef,
        }}
      />
    </div>
  );
}

export function HtmlRenderTimelineRow({
  row,
}: {
  row: Extract<TimelineRow, { kind: "html-render" }>;
}) {
  const ctx = use(TimelineRowCtx);
  const { onAppFullscreenChange } = ctx;
  const onFullscreenChange = (fullscreen: boolean) => onAppFullscreenChange(row.id, fullscreen);

  if (ctx.renderHtmlRender) {
    return <div className="min-w-0 px-1">{ctx.renderHtmlRender(row)}</div>;
  }
  return (
    <div className="html-preview-lane min-w-0 px-1">
      <HtmlRenderFrame
        key={row.htmlRender.attachmentId}
        environmentId={ctx.activeThreadEnvironmentId}
        htmlRender={row.htmlRender}
        threadRef={ctx.threadRef ?? undefined}
        onFullscreenChange={onFullscreenChange}
        collapsible
        {...(ctx.threadRef && ctx.onReplyToResponse
          ? { pin: { threadRef: ctx.threadRef, itemId: row.id } }
          : {})}
      />
    </div>
  );
}

export function McpAppTimelineRow({ row }: { row: Extract<TimelineRow, { kind: "mcp-app" }> }) {
  const ctx = use(TimelineRowCtx);
  const { awaitingUser } = use(TimelineRowActivityCtx);
  const gt = useGT();
  const receipts = use(SuperhumanReceipts);
  const [detailsExpanded, setDetailsExpanded] = useState(false);
  const key = receipts.appDrafts.get(row.itemId);
  const receipt = key ? receipts.outcomes.get(key) : undefined;

  return (
    <div className="min-w-0 px-1">
      {receipt ? (
        <div className="my-1.5 flex flex-wrap items-center gap-2 rounded-lg bg-muted/40 px-3 py-1.5 text-xs">
          <MailIcon aria-hidden className="size-3.5 text-muted-foreground" />
          <span className="flex-1">
            {receipt.state === "sent"
              ? gt`Email sent`
              : gt`Email scheduled for ${{ time: formatEmailReceiptTime(receipt.date) }} ET`}
          </span>
          <Button
            size="xs"
            variant="ghost-muted"
            aria-expanded={detailsExpanded}
            onClick={() => setDetailsExpanded((value) => !value)}
          >
            <T>Details</T>
          </Button>
        </div>
      ) : null}
      <div hidden={receipt !== undefined && !detailsExpanded}>
        <McpAppFrame
          key={row.mcpApp.attachmentId}
          environmentId={ctx.activeThreadEnvironmentId}
          threadId={row.sourceThreadId}
          conversationThreadId={ctx.threadRef?.threadId ?? row.sourceThreadId}
          itemId={row.itemId}
          revision={row.revision}
          app={row.mcpApp}
          onSendMessage={ctx.onSendAppMessage}
          awaitingUser={awaitingUser}
          onFullscreenChange={(fullscreen) => ctx.onAppFullscreenChange(row.id, fullscreen)}
        />
      </div>
    </div>
  );
}
