import { ReplyEvidenceButton } from "../../threads/ReplyEvidenceButton";
import { MessageMoreButton } from "../../threads/personal/MessageMoreButton";
import {
  emailCardKey,
  emailDraftsInMarkdown,
  isAtlasDraft,
  parseEmailBlock,
  uniqueAtlasDrafts,
} from "@t3tools/client-runtime/personal/email-cards";
import { formatSelectionQuote } from "@t3tools/client-runtime/personal/quote-reply";
import { splitEmailFences } from "@t3tools/client-runtime/personal/session-mode";
import type { ScopedThreadRef, OrchestrationV2ProjectedTurnItem } from "@t3tools/contracts";
import { type ComponentType, useMemo } from "react";
import { View } from "react-native";

import { scopedThreadKey } from "../../../lib/scopedEntities";
import { getComposerDraftSnapshot, setComposerDraftText } from "../../../state/use-composer-drafts";
import { EmailCard } from "../../threads/personal/EmailCard";
import {
  type MessageActionTarget,
  PersonalThreadContext,
} from "../../threads/personal/PersonalThreadContext";
import { LaneMarkdown } from "./LaneMarkdown";

export interface SessionPinnedCardProps {
  readonly threadRef: ScopedThreadRef;
  /** The pinned reply's markdown, email fences included. */
  readonly text: string;
  readonly messageId: string;
  readonly streaming: boolean;
  readonly evidenceReply?: OrchestrationV2ProjectedTurnItem | undefined;
  /** Posts a user message into the pinned reply's thread; null when the connection cannot. */
  readonly send: ((text: string) => Promise<void>) | null;
  readonly onQuoteIntoComposer?: () => void;
  readonly onOpenMessageActions?: (target: MessageActionTarget) => void;
}

/**
 * The seam for a pinned reply. Lanes render it through this one component type, so the native
 * email card can take its place by passing its own component as `PinnedCard`, or by replacing
 * this default.
 */
export type SessionPinnedCardComponent = ComponentType<SessionPinnedCardProps>;

/**
 * Renders prose as markdown and each ```email fence as an interactive EmailCard acting on the
 * lane's own thread, with Reply/quote and message actions wired into the lane.
 */
export function SessionPinnedCard(props: SessionPinnedCardProps) {
  const { send, onQuoteIntoComposer, onOpenMessageActions } = props;
  const threadKey = scopedThreadKey(props.threadRef.environmentId, props.threadRef.threadId);
  const actions = useMemo(
    () => ({
      environmentId: props.threadRef.environmentId,
      threadId: props.threadRef.threadId,
      threadKey,
      canOperate: send !== null,
      send: async (text: string) => {
        if (send === null) return false;
        return send(text).then(
          () => true,
          () => false,
        );
      },
      quoteIntoComposer: (quote: string) => {
        const current = getComposerDraftSnapshot(threadKey).text;
        setComposerDraftText(threadKey, `${quote}${current}`);
        onQuoteIntoComposer?.();
      },
      openMessageActions: (target: MessageActionTarget) => {
        onOpenMessageActions?.(target);
      },
    }),
    [
      onOpenMessageActions,
      onQuoteIntoComposer,
      props.threadRef.environmentId,
      props.threadRef.threadId,
      send,
      threadKey,
    ],
  );
  const replySelectedText =
    send === null
      ? undefined
      : (selected: string) => {
          const quote = formatSelectionQuote(selected);
          if (quote !== null) actions.quoteIntoComposer(quote);
        };
  const atlasDrafts = props.streaming ? [] : uniqueAtlasDrafts(emailDraftsInMarkdown(props.text));
  const lastAtlasKey = atlasDrafts.length >= 2 ? emailCardKey(atlasDrafts.at(-1)!) : null;
  return (
    <PersonalThreadContext.Provider value={actions}>
      <View>
        {splitEmailFences(props.text).map((segment) => {
          if (segment.kind === "markdown") {
            return (
              <LaneMarkdown
                key={`markdown:${segment.line}`}
                threadRef={props.threadRef}
                markdown={segment.text}
                onReplyText={replySelectedText}
              />
            );
          }
          const draft = parseEmailBlock(segment.body);
          if (draft === null) return null;
          return (
            <EmailCard
              key={`email:${segment.line}`}
              draft={draft}
              actionsHidden={props.streaming}
              approveAllDrafts={
                isAtlasDraft(draft) && emailCardKey(draft) === lastAtlasKey ? atlasDrafts : null
              }
            />
          );
        })}
        {!props.streaming && props.text.trim().length > 0 ? (
          <View className="flex-row">
            {props.evidenceReply?.item.runId ? (
              <ReplyEvidenceButton
                environmentId={props.threadRef.environmentId}
                threadId={props.threadRef.threadId}
                reply={props.evidenceReply}
              />
            ) : null}
            <MessageMoreButton
              target={{
                messageId: props.messageId,
                itemId: props.messageId,
                role: "assistant",
                text: props.text,
                streaming: false,
              }}
              iconSize={16}
              hidePin
            />
          </View>
        ) : null}
      </View>
    </PersonalThreadContext.Provider>
  );
}
