import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { shouldPreserveAssistantLineBreaks } from "@t3tools/shared/assistantInsights";
import type { EnvironmentId, ScopedThreadRef } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { PinIcon, PinOffIcon } from "lucide-react";

import { type PinnedSurface, useRightPanelStore } from "../../rightPanelStore";
import { useThreadVisibleTurnItems } from "../../state/entities";
import ChatMarkdown from "../ChatMarkdown";
import { Button } from "../ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "../ui/empty";
import { HtmlRenderFrame } from "./HtmlRenderFrame";
import { QuoteReplySourceContext } from "./quoteReply";

/** A pinned reply, read from its thread's live items so streaming and edits stay current. */
export function PinnedMessagePanel(props: {
  readonly panelRef: ScopedThreadRef;
  readonly environmentId: EnvironmentId;
  readonly surface: PinnedSurface;
  readonly cwd: string | undefined;
}) {
  const gt = useGT();
  const { surface, panelRef } = props;
  const threadRef = scopeThreadRef(panelRef.environmentId, surface.threadId);
  const items = useThreadVisibleTurnItems(threadRef);
  const item = items.find((entry) => entry.item.id === surface.itemId)?.item;
  const unpin = () => useRightPanelStore.getState().closeSurface(panelRef, surface.id);
  // An empty timeline is one still loading; a pinned thread has at least the pinned item.
  const loading = items.length === 0;
  const message = item?.type === "assistant_message" ? item : null;
  const missing = !loading && surface.htmlRender === undefined && message === null;

  return (
    <div className="flex size-full min-h-0 flex-col">
      <div className="flex h-9 shrink-0 items-center gap-2 border-b border-border/70 px-3 text-muted-foreground text-xs">
        <PinIcon aria-hidden className="size-3.5 shrink-0" />
        <span className="min-w-0 flex-1 truncate">
          {surface.htmlRender?.title ?? <T>Pinned reply</T>}
        </span>
        <Button type="button" size="xs" variant="ghost" onClick={unpin}>
          <PinOffIcon aria-hidden className="size-3" />
          <T>Unpin</T>
        </Button>
      </div>
      {missing ? (
        <Empty className="min-h-0 flex-1 justify-center-safe">
          <EmptyMedia variant="icon">
            <PinOffIcon />
          </EmptyMedia>
          <EmptyHeader>
            <EmptyTitle>{gt`Pinned reply unavailable`}</EmptyTitle>
            <EmptyDescription>
              {gt`This reply is no longer in the thread. It may have been reverted or removed.`}
            </EmptyDescription>
          </EmptyHeader>
          <Button type="button" size="sm" variant="outline" onClick={unpin}>
            <T>Unpin</T>
          </Button>
        </Empty>
      ) : (
        <div
          className="min-h-0 flex-1 overflow-y-auto px-4 py-3"
          data-quote-reply-source="true"
          data-assistant-citation-source={message?.messageId}
          data-assistant-citation-environment={threadRef.environmentId}
          data-assistant-citation-thread={threadRef.threadId}
        >
          {surface.htmlRender !== undefined ? (
            <HtmlRenderFrame
              key={surface.htmlRender.attachmentId}
              environmentId={props.environmentId}
              htmlRender={surface.htmlRender}
              threadRef={threadRef}
            />
          ) : message !== null ? (
            <QuoteReplySourceContext value>
              <ChatMarkdown
                text={message.text}
                className="assistant-reply-markdown"
                renderInsights
                cwd={props.cwd}
                threadRef={threadRef}
                isStreaming={message.streaming}
                streamingId={`pinned:${message.id}`}
                lineBreaks={shouldPreserveAssistantLineBreaks(message.text)}
              />
            </QuoteReplySourceContext>
          ) : null}
        </div>
      )}
    </div>
  );
}
