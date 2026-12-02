import { SessionRequests } from "./SessionRequests";
import { FocusedApprovalEntry } from "../FocusedApprovalEntry";
import { PERSONAL_SHELL } from "../personal-shell";
import { PersonalThreadContext } from "../../threads/personal/PersonalThreadContext";
import { MessageMoreButton } from "../../threads/personal/MessageMoreButton";
import {
  readPinnedOffset,
  savePinnedOffset,
  readSessionPassage,
  restoredSessionOffset,
  saveSessionPassage,
  visibleSessionAnchor,
} from "./sessionReadingPosition";
import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { parseEmailBlock } from "@t3tools/client-runtime/personal/email-cards";
import {
  type AssistantMessageItem,
  type LaneArtifactKind,
  pickLaneArtifact,
  pinnedCardSummary,
  splitEmailFences,
  windowLastExchange,
} from "@t3tools/client-runtime/personal/session-mode";
import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/models";
import {
  AuthOrchestrationOperateScope,
  type OrchestrationV2ProjectedTurnItem,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import {
  type ReactNode,
  type Ref,
  useImperativeHandle,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  AppState,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  Pressable,
  ScrollView,
  type ScrollViewInstance,
  type TextInputInstance,
  View,
} from "react-native";

import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../../components/ui/AppText";

import { scopedThreadKey } from "../../../lib/scopedEntities";
import { useQuietThreadShell } from "../../../state/entities";
import { readEnvironmentScope } from "../../../state/session";
import { serverEnvironment } from "../../../state/server";
import { environmentThreadDetails, threadEnvironment } from "../../../state/threads";
import { useAtomCommand } from "../../../state/use-atom-command";
import { getComposerDraftSnapshot, setComposerDraftText } from "../../../state/use-composer-drafts";
import { useOpenWorkspaceDetail } from "../../layout/useOpenWorkspaceDetail";
import { EmailSendEvidence } from "../../threads/personal/EmailSendEvidence";
import { MessageActionSheet } from "../../threads/personal/MessageActionSheet";
import type {
  MessageActionTarget,
  PersonalThreadActions,
} from "../../threads/personal/PersonalThreadContext";
import { readingKeyFor } from "../../threads/personal/readingKey";
import { toggleReadAloud, useReadingKey } from "../../threads/personal/readAloudPlayer";
import { usePersonalThreadSettings } from "../../threads/personal/useHostClientSettings";
import { LaneComposer } from "./LaneComposer";
import { SessionPinnedCard, type SessionPinnedCardComponent } from "./SessionPinnedCard";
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
  readonly evidenceReply: TurnItem | undefined;
  readonly PinnedCard: SessionPinnedCardComponent;
  readonly send: ((text: string) => Promise<void>) | null;
  readonly onQuoteIntoComposer: () => void;
  readonly onOpenMessageActions: (target: MessageActionTarget) => void;
}) {
  const text = useStreamedText(props.threadRef, props.artifact);
  const { PinnedCard } = props;
  return (
    <PinnedCard
      threadRef={props.threadRef}
      text={text}
      messageId={props.artifact.id}
      evidenceReply={props.evidenceReply}
      streaming={props.artifact.streaming}
      send={props.send}
      onQuoteIntoComposer={props.onQuoteIntoComposer}
      onOpenMessageActions={props.onOpenMessageActions}
    />
  );
}

function AssistantReply(props: {
  readonly threadRef: ScopedThreadRef;
  readonly item: AssistantMessageItem;
  readonly evidenceReply: TurnItem;
  readonly send: ((text: string) => Promise<void>) | null;
  readonly onQuoteIntoComposer: () => void;
  readonly onOpenMessageActions: (target: MessageActionTarget) => void;
}) {
  const text = useStreamedText(props.threadRef, props.item);
  if (text.trim().length === 0) return null;
  return (
    <View className={props.item.phase === "commentary" ? "opacity-70" : undefined}>
      <SessionPinnedCard
        threadRef={props.threadRef}
        text={text}
        messageId={props.item.id}
        evidenceReply={props.evidenceReply}
        streaming={props.item.streaming}
        send={props.send}
        onQuoteIntoComposer={props.onQuoteIntoComposer}
        onOpenMessageActions={props.onOpenMessageActions}
      />
    </View>
  );
}

type CapturePassage = () => () => void;

function usePassageFlush(saveReading: () => void) {
  const saveReadingRef = useRef(saveReading);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- flush the current passage when the OS backgrounds or unmounts the pane.
  useEffect(() => {
    saveReadingRef.current = saveReading;
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- backgrounding and unmounting flush the latest native offset.
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state !== "active") saveReadingRef.current();
    });
    return () => {
      subscription.remove();
      saveReadingRef.current();
    };
  }, []);
}

function PinnedReader(props: {
  readonly threadKey: string;
  readonly messageId: string;
  readonly focusPin: boolean;
  readonly pinMaxHeight: `${number}%`;
  readonly readerRef?: Ref<CapturePassage>;
  readonly children: ReactNode;
}) {
  const { focusPin } = props;
  const scrollRef = useRef<ScrollViewInstance>(null);
  const [initialOffset] = useState(() => readPinnedOffset(props.threadKey, props.messageId));
  const offset = useRef(initialOffset);
  const dragged = useRef(false);
  const save = () => {
    if (dragged.current) savePinnedOffset(props.threadKey, props.messageId, offset.current);
  };
  usePassageFlush(save);
  useImperativeHandle(props.readerRef, () => () => {
    const y = offset.current;
    return () => scrollRef.current?.scrollTo({ y, animated: false });
  });
  const handleScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (dragged.current) offset.current = Math.max(0, event.nativeEvent.contentOffset.y);
  };
  return (
    <ScrollView
      ref={scrollRef}
      style={focusPin ? undefined : { maxHeight: props.pinMaxHeight }}
      className={focusPin ? "min-h-0 flex-1" : "shrink-0 border-b border-border"}
      keyboardDismissMode="interactive"
      contentContainerClassName="px-4 py-3"
      keyboardShouldPersistTaps="handled"
      scrollEventThrottle={100}
      onScrollBeginDrag={() => {
        dragged.current = true;
      }}
      onScroll={handleScroll}
      onScrollEndDrag={(event) => {
        handleScroll(event);
        save();
      }}
      onMomentumScrollEnd={(event) => {
        handleScroll(event);
        save();
      }}
      onContentSizeChange={() => {
        if (!dragged.current && initialOffset > 0)
          scrollRef.current?.scrollTo({ y: initialOffset, animated: false });
      }}
    >
      {props.children}
    </ScrollView>
  );
}

function ConversationReader(props: {
  readonly threadKey: string;
  readonly readerRef: Ref<CapturePassage>;
  readonly threadRef: ScopedThreadRef;
  readonly items: ReadonlyArray<TurnItem>;
  readonly artifact: AssistantMessageItem | null;
  readonly working: boolean;
  readonly send: ReturnType<typeof useLaneSend>;
  readonly focusComposer: () => void;
  readonly setActionTarget: (target: MessageActionTarget) => void;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  const { threadKey, working, send, focusComposer, setActionTarget } = props;
  const scrollRef = useRef<ScrollViewInstance>(null);
  const [initialPosition] = useState(() => readSessionPassage(threadKey));
  const rowLayouts = useRef(new Map<string, { y: number; height: number }>());
  const restoreAnchor = useRef(initialPosition?.followingEnd ? undefined : initialPosition?.anchor);
  const dragged = useRef(false);

  const nearBottomRef = useRef(initialPosition?.followingEnd ?? true);
  const offsetRef = useRef(initialPosition?.offset ?? 0);
  const [expanded, setExpanded] = useState(
    initialPosition?.expanded === true ||
      (!!initialPosition?.anchor && !initialPosition.followingEnd),
  );

  const hiddenIds = new Set(props.artifact === null ? [] : [props.artifact.id]);
  const window = windowLastExchange(props.items.filter(isMessageItem), {
    id: (entry) => entry.item.id,
    isMessage: () => true,
    isUserMessage: (entry) => entry.item.type === "user_message",
    hiddenIds,
    expanded,
  });
  const totalMessages = props.items.filter(
    (entry) => isMessageItem(entry) && !hiddenIds.has(entry.item.id),
  ).length;
  const handleScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (event.nativeEvent.layoutMeasurement.height <= 0) return;
    const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
    const distanceFromBottom = contentSize.height - (contentOffset.y + layoutMeasurement.height);
    if (dragged.current) nearBottomRef.current = distanceFromBottom <= 64;
    offsetRef.current = Math.max(0, contentOffset.y);
  };

  const saveReading = () => {
    if (!dragged.current) return;
    saveSessionPassage(threadKey, {
      offset: offsetRef.current,
      followingEnd: nearBottomRef.current,
      expanded,
      anchor: visibleSessionAnchor(rowLayouts.current, offsetRef.current),
    });
  };
  usePassageFlush(saveReading);
  const showEarlier = (next: boolean) => {
    if (next) nearBottomRef.current = false;
    else rowLayouts.current.clear();
    restoreAnchor.current = undefined;
    dragged.current = true;
    setExpanded(next);
    saveSessionPassage(threadKey, {
      offset: offsetRef.current,
      followingEnd: nearBottomRef.current,
      expanded: next,
    });
  };

  useImperativeHandle(props.readerRef, () => () => {
    const offset = offsetRef.current;
    const anchor = visibleSessionAnchor(rowLayouts.current, offset);
    return () => {
      const row = anchor && rowLayouts.current.get(anchor.id);
      scrollRef.current?.scrollTo({
        y: row && anchor ? restoredSessionOffset(row, anchor.inset) : offset,
        animated: false,
      });
    };
  });
  return (
    <ScrollView
      ref={scrollRef}
      className="min-h-0 flex-1"
      contentContainerClassName="gap-3 px-4 py-3"
      keyboardDismissMode="interactive"
      keyboardShouldPersistTaps="handled"
      contentOffset={initialPosition == null ? undefined : { x: 0, y: initialPosition.offset }}
      maintainVisibleContentPosition={{ minIndexForVisible: 0 }}
      scrollEventThrottle={100}
      onScrollBeginDrag={() => {
        dragged.current = true;
        restoreAnchor.current = undefined;
      }}
      onScrollEndDrag={(e) => {
        handleScroll(e);
        saveReading();
      }}
      onMomentumScrollEnd={(e) => {
        handleScroll(e);
        saveReading();
      }}
      onScroll={handleScroll}
      onContentSizeChange={() => {
        if (!dragged.current && initialPosition && !initialPosition.followingEnd) {
          const anchor = restoreAnchor.current;
          const row = anchor && rowLayouts.current.get(anchor.id);
          scrollRef.current?.scrollTo({
            y: row && anchor ? restoredSessionOffset(row, anchor.inset) : initialPosition.offset,
            animated: false,
          });
        } else if (nearBottomRef.current) {
          scrollRef.current?.scrollToEnd({ animated: false });
        }
      }}
    >
      {window.earlierCount > 0 ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => showEarlier(true)}
          className="min-h-11 items-center justify-center rounded-xl border border-border active:opacity-70"
        >
          <Text textRole="footnote" className="text-foreground-muted">
            {gt("Show earlier ({count})", { count: window.earlierCount })}
          </Text>
        </Pressable>
      ) : expanded && totalMessages > 2 ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => showEarlier(false)}
          className="min-h-11 items-center justify-center rounded-xl border border-border active:opacity-70"
        >
          <Text textRole="footnote" className="text-foreground-muted">
            {gt("Hide earlier")}
          </Text>
        </Pressable>
      ) : null}
      {window.entries.map((entry) => (
        <View
          key={entry.item.id}
          onLayout={(event) => {
            const { y, height } = event.nativeEvent.layout;
            rowLayouts.current.set(entry.item.id, { y, height });
            const anchor = restoreAnchor.current;
            if (anchor?.id === entry.item.id) {
              scrollRef.current?.scrollTo({
                y: restoredSessionOffset({ y, height }, anchor.inset),
                animated: false,
              });
            }
          }}
        >
          {entry.item.type === "user_message" ? (
            <View
              key={entry.item.id}
              className="max-w-[88%] self-end rounded-2xl bg-secondary px-3 py-2"
            >
              <Text selectable textRole="body" className="text-foreground">
                {entry.item.text}
              </Text>
              <View className="self-end">
                <MessageMoreButton
                  target={{
                    messageId: entry.item.id,
                    itemId: entry.item.id,
                    role: "user",
                    text: entry.item.text,
                    streaming: false,
                  }}
                  iconSize={16}
                />
              </View>
            </View>
          ) : (
            <AssistantReply
              key={entry.item.id}
              threadRef={props.threadRef}
              item={entry.item}
              evidenceReply={entry}
              send={send}
              onQuoteIntoComposer={focusComposer}
              onOpenMessageActions={setActionTarget}
            />
          )}
        </View>
      ))}
      {working && !PERSONAL_SHELL ? (
        <View className="flex-row items-center gap-2" accessibilityRole="progressbar">
          <AppActivityIndicator size="small" />
          <Text textRole="footnote" className="text-foreground-muted">
            {gt("Working")}
          </Text>
        </View>
      ) : null}
      {props.children}
    </ScrollView>
  );
}

/**
 * A lane's or the plate's content: the pinned reply over the last exchange ("Show earlier"
 * reveals the rest) and a voice-capable composer. Messages follow the thread's own event stream.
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
  readonly prioritizePin?: boolean;
  readonly pinnedFooter?: ReactNode;
  readonly emptyPin: string | null;
  readonly composerPlaceholder: string;
  readonly compactApproval?: boolean | undefined;
  readonly showApprovalEntry?: boolean | undefined;
}) {
  const registry = useContext(RegistryContext);
  const settings = usePersonalThreadSettings();
  const readingKey = useReadingKey();
  const shell = useQuietThreadShell(props.threadRef);
  const config = useAtomValue(serverEnvironment.configValueAtom(props.threadRef.environmentId));
  const send = useLaneSend(props.threadRef);
  const interrupt = useAtomCommand(threadEnvironment.interruptTurn, { reportFailure: false });
  const readerRef = useRef<CapturePassage>(null);
  const inputRef = useRef<TextInputInstance>(null);
  const threadKey = scopedThreadKey(props.threadRef.environmentId, props.threadRef.threadId);
  const [actionTarget, setActionTarget] = useState<MessageActionTarget | null>(null);
  const working = shell !== null && threadRuntimeIsActive(shell.runtime);
  const waitingOnRequest =
    shell !== null &&
    (shell.hasPendingApprovals ||
      shell.hasPendingUserInput ||
      shell.hasActionableProposedPlan ||
      (shell.pendingSubagentRequest ?? null) !== null);
  const focusComposer = () => inputRef.current?.focus();

  const handleStop = () => {
    void interrupt({
      environmentId: props.threadRef.environmentId,
      input: { threadId: props.threadRef.threadId },
    });
  };

  const withCommand =
    config?.environment.capabilities.voiceReading === true &&
    config.settings.voiceReadingCommand !== "" &&
    readEnvironmentScope(props.threadRef.environmentId, AuthOrchestrationOperateScope);

  const sheetActions: PersonalThreadActions = {
    environmentId: props.threadRef.environmentId,
    threadId: props.threadRef.threadId,
    threadKey,
    canOperate: send !== null,
    send: async (text) => {
      if (send === null) return false;
      return send(text).then(
        () => true,
        () => false,
      );
    },
    quoteIntoComposer: (quote) => {
      const current = getComposerDraftSnapshot(threadKey).text;
      setComposerDraftText(threadKey, `${quote}${current}`);
      focusComposer();
    },
    openMessageActions: setActionTarget,
  };

  const focusPin = props.prioritizePin === true && props.artifact !== null && !props.pinCollapsed;
  let pin: ReactNode = null;
  if (props.artifact !== null && !props.pinCollapsed) {
    pin = (
      <PinnedReader
        key={props.artifact.id}
        threadKey={threadKey}
        messageId={props.artifact.id}
        focusPin={focusPin}
        pinMaxHeight={props.pinMaxHeight}
        readerRef={focusPin ? readerRef : undefined}
      >
        <PinnedReply
          threadRef={props.threadRef}
          artifact={props.artifact}
          evidenceReply={props.items.find((row) => row.item.id === props.artifact?.id)}
          PinnedCard={props.PinnedCard}
          send={send}
          onQuoteIntoComposer={focusComposer}
          onOpenMessageActions={setActionTarget}
        />
        {focusPin && waitingOnRequest && shell ? <SessionRequests shell={shell} /> : null}
        {focusPin ? props.pinnedFooter : null}
      </PinnedReader>
    );
  } else if (props.artifact === null && props.emptyPin !== null) {
    pin = (
      <Text textRole="footnote" className="border-b border-border px-4 py-3 text-foreground-muted">
        {props.emptyPin}
      </Text>
    );
  }

  return (
    <EmailSendEvidence threadRef={props.threadRef}>
      <PersonalThreadContext value={sheetActions}>
        <View className="min-h-0 flex-1">
          {pin}
          {!focusPin ? (
            <ConversationReader
              threadKey={threadKey}
              items={props.items}
              artifact={props.artifact}
              threadRef={props.threadRef}
              send={send}
              focusComposer={focusComposer}
              setActionTarget={setActionTarget}
              working={working}
              readerRef={readerRef}
            >
              {waitingOnRequest && shell ? <SessionRequests shell={shell} /> : null}
            </ConversationReader>
          ) : null}
          {PERSONAL_SHELL && shell ? (
            <FocusedApprovalEntry
              key={threadKey}
              origin={props.threadRef}
              originTitle={shell.title}
              compact={props.compactApproval}
              showEntry={props.showApprovalEntry}
              captureReturn={() => {
                const input = inputRef.current;
                const wasFocused = input?.isFocused();
                const restore = readerRef.current?.();
                return () => {
                  if (wasFocused) input?.focus();
                  restore?.();
                };
              }}
            />
          ) : null}
          <LaneComposer
            threadRef={props.threadRef}
            send={send}
            placeholder={props.composerPlaceholder}
            destination={shell?.title || props.composerPlaceholder}
            working={working}
            onStop={handleStop}
            inputRef={inputRef}
          />
          {actionTarget !== null ? (
            <MessageActionSheet
              target={actionTarget}
              thread={sheetActions}
              reading={readingKey === readingKeyFor(threadKey, actionTarget.messageId)}
              onReadAloud={(target) =>
                toggleReadAloud({
                  key: readingKeyFor(threadKey, target.messageId),
                  markdown: target.text,
                  environmentId: props.threadRef.environmentId,
                  registry,
                  withCommand,
                  speed: settings.voiceReadingSpeed,
                })
              }
              onClose={() => setActionTarget(null)}
            />
          ) : null}
        </View>
      </PersonalThreadContext>
    </EmailSendEvidence>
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
