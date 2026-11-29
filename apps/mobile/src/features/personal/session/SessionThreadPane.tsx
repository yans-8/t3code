import { parseEmailBlock } from "@t3tools/client-runtime/personal/email-cards";
import { useAtomValue } from "@effect/atom-react";
import {
  type AssistantMessageItem,
  type LaneArtifactKind,
  pickLaneArtifact,
  pinnedCardSummary,
  splitEmailFences,
  windowLastExchange,
} from "@t3tools/client-runtime/personal/session-mode";
import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/models";
import type { OrchestrationV2ProjectedTurnItem, ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { type ReactNode, useRef, useState } from "react";
import { Pressable, ScrollView, type ScrollViewInstance, View } from "react-native";

import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { useQuietThreadShell } from "../../../state/entities";
import { environmentThreadDetails } from "../../../state/threads";
import { useOpenWorkspaceDetail } from "../../layout/useOpenWorkspaceDetail";
import { LaneComposer } from "./LaneComposer";
import { LaneMarkdown } from "./LaneMarkdown";
import type { SessionPinnedCardComponent } from "./SessionPinnedCard";
import { useLaneSend } from "./useLaneSend";

type TurnItem = OrchestrationV2ProjectedTurnItem;
type MessageTurnItem = TurnItem & {
  readonly item: Extract<TurnItem["item"], { readonly type: "user_message" | "assistant_message" }>;
};

function isMessageItem(entry: TurnItem): entry is MessageTurnItem {
  return entry.item.type === "user_message" || entry.item.type === "assistant_message";
}

/**
 * A thread's rows and the reply it pins. The rows hold through streamed text, so the pin is
 * chosen again when a reply's structure changes or it finishes, not on every token.
 */
export function useLaneArtifact(threadRef: ScopedThreadRef, kind: LaneArtifactKind) {
  const items = useAtomValue(environmentThreadDetails.timelineVisibleTurnItemsAtom(threadRef));
  return { items, artifact: pickLaneArtifact(items, kind) };
}

/** The collapsed line for a pinned reply: its email's subject, else its first line of prose. */
export function laneArtifactSummary(artifact: AssistantMessageItem): string | null {
  const subjects = splitEmailFences(artifact.text).flatMap((segment) =>
    segment.kind === "email" ? [parseEmailBlock(segment.body)?.subject ?? ""] : [],
  );
  return pinnedCardSummary(
    artifact.text,
    subjects.findLast((subject) => subject.trim().length > 0) ?? null,
  );
}

function useStreamedText(threadRef: ScopedThreadRef, item: AssistantMessageItem): string {
  const text = useAtomValue(environmentThreadDetails.assistantMessageTextAtom(threadRef, item.id));
  return text ?? item.text;
}

function PinnedReply(props: {
  readonly threadRef: ScopedThreadRef;
  readonly artifact: AssistantMessageItem;
  readonly PinnedCard: SessionPinnedCardComponent;
  readonly send: ((text: string) => Promise<void>) | null;
}) {
  const text = useStreamedText(props.threadRef, props.artifact);
  const { PinnedCard } = props;
  return (
    <PinnedCard
      threadRef={props.threadRef}
      text={text}
      streaming={props.artifact.streaming}
      send={props.send}
    />
  );
}

function AssistantReply(props: {
  readonly threadRef: ScopedThreadRef;
  readonly item: AssistantMessageItem;
}) {
  const text = useStreamedText(props.threadRef, props.item);
  if (text.trim().length === 0) return null;
  return (
    <View className={props.item.phase === "commentary" ? "opacity-70" : undefined}>
      <LaneMarkdown markdown={text} />
    </View>
  );
}

/**
 * A lane's or the plate's content: the pinned reply over the last exchange ("Show earlier"
 * reveals the rest) and a composer. Messages follow the thread's own event stream.
 */
export function SessionThreadBody(props: {
  readonly threadRef: ScopedThreadRef;
  readonly items: ReadonlyArray<TurnItem>;
  readonly artifact: AssistantMessageItem | null;
  readonly PinnedCard: SessionPinnedCardComponent;
  /** Folded away on a phone to give the conversation room. */
  readonly pinCollapsed: boolean;
  /** The share of the pane the pinned reply may take before it scrolls. */
  readonly pinMaxHeight: `${number}%`;
  readonly emptyPin: string | null;
  readonly composerPlaceholder: string;
}) {
  const gt = useGT();
  const shell = useQuietThreadShell(props.threadRef);
  const send = useLaneSend(props.threadRef);
  const openLaneThread = useOpenLaneThread();
  const scrollRef = useRef<ScrollViewInstance>(null);
  const [expanded, setExpanded] = useState(false);
  const hiddenIds = new Set(props.artifact === null ? [] : [props.artifact.id]);
  const window = windowLastExchange(props.items.filter(isMessageItem), {
    id: (entry) => entry.item.id,
    isMessage: () => true,
    isUserMessage: (entry) => entry.item.type === "user_message",
    hiddenIds,
    expanded,
  });
  const working = shell !== null && threadRuntimeIsActive(shell.runtime);
  const waitingOnRequest =
    shell !== null &&
    (shell.hasPendingApprovals ||
      shell.hasPendingUserInput ||
      (shell.pendingSubagentRequest ?? null) !== null);
  const openThread = () => openLaneThread(props.threadRef);

  let pin: ReactNode = null;
  if (props.artifact !== null && !props.pinCollapsed) {
    pin = (
      <ScrollView
        style={{ maxHeight: props.pinMaxHeight }}
        className="shrink-0 border-b border-border"
        contentContainerClassName="px-4 py-3"
      >
        <PinnedReply
          key={props.artifact.id}
          threadRef={props.threadRef}
          artifact={props.artifact}
          PinnedCard={props.PinnedCard}
          send={send}
        />
      </ScrollView>
    );
  } else if (props.artifact === null && props.emptyPin !== null) {
    pin = (
      <Text textRole="footnote" className="border-b border-border px-4 py-3 text-foreground-muted">
        {props.emptyPin}
      </Text>
    );
  }

  return (
    <View className="min-h-0 flex-1">
      {pin}
      <ScrollView
        ref={scrollRef}
        className="min-h-0 flex-1"
        contentContainerClassName="gap-3 px-4 py-3"
        keyboardDismissMode="interactive"
        onContentSizeChange={() => {
          if (!expanded) scrollRef.current?.scrollToEnd({ animated: false });
        }}
      >
        {window.earlierCount > 0 ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => setExpanded(true)}
            className="min-h-11 items-center justify-center rounded-xl border border-border"
          >
            <Text textRole="footnote" className="text-foreground-muted">
              {gt("Show earlier ({count})", { count: window.earlierCount })}
            </Text>
          </Pressable>
        ) : null}
        {window.entries.map((entry) =>
          entry.item.type === "user_message" ? (
            <View
              key={entry.item.id}
              className="max-w-[88%] self-end rounded-2xl bg-secondary px-3 py-2"
            >
              <Text selectable textRole="body" className="text-foreground">
                {entry.item.text}
              </Text>
            </View>
          ) : (
            <AssistantReply key={entry.item.id} threadRef={props.threadRef} item={entry.item} />
          ),
        )}
        {working ? (
          <View className="flex-row items-center gap-2" accessibilityRole="progressbar">
            <AppActivityIndicator size="small" />
            <Text textRole="footnote" className="text-foreground-muted">
              {gt("Working")}
            </Text>
          </View>
        ) : null}
        {waitingOnRequest ? (
          <View className="gap-2 rounded-2xl border border-border bg-card p-3">
            <Text textRole="footnote" className="text-foreground">
              {gt("This thread is waiting on an approval or an answer.")}
            </Text>
            <Button tone="secondary" label={gt("Open thread")} onPress={openThread} />
          </View>
        ) : null}
      </ScrollView>
      <LaneComposer send={send} placeholder={props.composerPlaceholder} />
    </View>
  );
}

/** Opens the full thread screen for a lane, for its tools, diffs and requests. */
export function useOpenLaneThread() {
  const openDetail = useOpenWorkspaceDetail();
  return (threadRef: ScopedThreadRef) =>
    openDetail({
      name: "Thread",
      params: {
        environmentId: String(threadRef.environmentId),
        threadId: String(threadRef.threadId),
      },
    });
}
