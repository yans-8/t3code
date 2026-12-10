import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  isAwaitingReply,
  type NeedsYouEntry,
  needsYouAnswers,
  needsYouQuestionText,
  oneTapStructuredQuestion,
} from "@t3tools/client-runtime/personal/needs-you";
import {
  latestAssistantReplyText,
  quickReplySendText,
} from "@t3tools/client-runtime/personal/quick-replies";
import { buildPendingUserInputAnswers } from "@t3tools/client-runtime/state/pending-user-input";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { PendingThreadRequests } from "@t3tools/client-runtime/state/thread-requests";
import {
  MessageId,
  type OrchestrationV2ProjectedTurnItem,
  type OrchestrationV2ThreadProjection,
} from "@t3tools/contracts";
import { resolveThreadTitlePresentation } from "@t3tools/shared/threadTitleIcon";
import { AsyncResult, Atom } from "effect/reactivity";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable, View, type AccessibilityActionEvent } from "react-native";

import { RelativeTime } from "../../components/RelativeTime";
import { ThreadTitleMark } from "../../components/ThreadTitleMark";
import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { m } from "../../i18n/messages";
import * as Haptics from "../../lib/appHaptics";
import { uuidv4 } from "../../lib/uuid";
import { environmentThreadDetails, threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { useScaledTextRole } from "../settings/appearance/useScaledTextRole";
import { AnswerButtonRow, type AnswerButton } from "./AnswerButtonRow";

const NO_ITEMS_ATOM = Atom.make<OrchestrationV2ThreadProjection["visibleTurnItems"]>(
  Object.freeze([]),
).pipe(Atom.withLabel("needs-you-card-items:none"));
const NO_REQUESTS_ATOM = Atom.make<PendingThreadRequests | null>(null).pipe(
  Atom.withLabel("needs-you-card-requests:none"),
);
const selectReplyText = (items: ReadonlyArray<Pick<OrchestrationV2ProjectedTurnItem, "item">>) =>
  latestAssistantReplyText(items);

/** The card's soft shadow from the redesign: no outline, a faint lift off the page. */
const CARD_SHADOW = {
  shadowColor: "#14171B",
  shadowOpacity: 0.06,
  shadowRadius: 6,
  shadowOffset: { width: 0, height: 1 },
  elevation: 1,
} as const;

/**
 * A Needs you item as a card: the thread, what the agent is asking in its own words, and the
 * answers it offers as buttons, so most items are answered without opening the thread. Answers
 * come from the agent's own reply or its structured question; nothing is generated.
 */
export function NeedsYouCard(props: {
  readonly entry: NeedsYouEntry;
  readonly thread: EnvironmentThreadShell;
  /** The one-line reason the list shows, used when there is no question to quote. */
  readonly reasonText: string;
  readonly visible: boolean;
  readonly selected: boolean;
  readonly stuck: {
    readonly restarting: boolean;
    readonly onRestart: () => void;
    readonly onDismiss: () => void;
  } | null;
  readonly accessibilityHint: string;
  readonly accessibilityActions: ReadonlyArray<{ readonly name: string; readonly label: string }>;
  readonly onAccessibilityAction: (event: AccessibilityActionEvent) => void;
  readonly onOpen: () => void;
  readonly onPeek: () => void;
}) {
  const gt = useGT();
  const titleRole = useScaledTextRole("body");
  const timeRole = useScaledTextRole("label");
  const bodyRole = useScaledTextRole("footnote");
  const { thread, entry } = props;
  const ref = scopeThreadRef(thread.environmentId, thread.id);
  const startTurn = useAtomCommand(threadEnvironment.startTurn, { reportFailure: false });
  const respondToUserInput = useAtomCommand(threadEnvironment.respondToUserInput, {
    reportFailure: false,
  });
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);

  const awaitingReply = isAwaitingReply(thread);
  // Only an item that is asking something loads its thread, and only while the screen shows it.
  const readsThread =
    props.visible &&
    props.stuck === null &&
    entry.heldReason === undefined &&
    !thread.hasPendingApprovals &&
    (thread.hasPendingUserInput || awaitingReply);
  // The server sends the question and answers on the shell row; older servers omit it.
  const preview = thread.awaitingReplyPreview;
  const replyText = useAtomValue(
    readsThread && awaitingReply && preview == null
      ? environmentThreadDetails.timelineVisibleTurnItemsAtom(ref)
      : NO_ITEMS_ATOM,
    selectReplyText,
  );
  const requests = useAtomValue(
    readsThread && thread.hasPendingUserInput
      ? environmentThreadDetails.pendingRequestsAtom(ref)
      : NO_REQUESTS_ATOM,
  );
  const userInput = requests?.userInputs[0] ?? null;
  const structured = userInput === null ? null : oneTapStructuredQuestion(userInput);

  const question =
    userInput?.questions[0]?.question ??
    (awaitingReply
      ? preview != null
        ? preview.question
        : needsYouQuestionText(replyText)
      : null) ??
    props.reasonText;

  const fail = (title: string, error?: unknown) => {
    setSending(false);
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    Dialog.alert(title, errorDisplayMessage(error, m) ?? gt`Nothing was sent to the thread.`);
  };

  const sendReply = (text: string) => {
    if (sending) return;
    void Haptics.selectionAsync();
    setSending(true);
    void startTurn({
      environmentId: thread.environmentId,
      input: {
        threadId: thread.id,
        message: { messageId: MessageId.make(uuidv4()), role: "user", text, attachments: [] },
        modelSelection: thread.modelSelection,
        runtimeMode: thread.runtimeMode,
        interactionMode: thread.interactionMode,
        createdAt: new Date().toISOString(),
      },
    }).then(
      (result) => {
        if (AsyncResult.isFailure(result)) {
          fail(gt`Could not send the answer`);
          return;
        }
        setSent(true);
        setSending(false);
      },
      (error: unknown) => fail(gt`Could not send the answer`, error),
    );
  };

  const answerStructured = (value: string) => {
    if (sending || userInput === null || structured === null) return;
    const answers = buildPendingUserInputAnswers([structured], {
      [structured.id]: { selectedOptionValues: [value] },
    });
    if (answers === null) return;
    void Haptics.selectionAsync();
    setSending(true);
    void respondToUserInput({
      environmentId: thread.environmentId,
      input: { threadId: thread.id, requestId: userInput.requestId, answers },
    }).then(
      (result) => {
        if (AsyncResult.isFailure(result)) {
          fail(gt`Could not send the answer`);
          return;
        }
        setSent(true);
        setSending(false);
      },
      (error: unknown) => fail(gt`Could not send the answer`, error),
    );
  };

  const answerButtons: AnswerButton[] = sent
    ? []
    : structured !== null
      ? structured.options.map((option) => ({
          key: option.value ?? option.label,
          label: option.label,
          onPress: () => answerStructured(option.value ?? option.label),
        }))
      : awaitingReply && userInput === null
        ? (preview != null
            ? preview.answers.map((label) => ({ label, sendText: quickReplySendText(label) }))
            : needsYouAnswers(replyText)
          ).map((answer) => ({
            key: answer.label,
            label: answer.label,
            onPress: () => sendReply(answer.sendText),
          }))
        : [];
  const open: AnswerButton = {
    key: "open",
    label: gt({ context: "verb, open a thread" })`Open`,
    accessibilityLabel: gt`Open ${{ title: thread.title }}`,
    onPress: () => {
      void Haptics.selectionAsync();
      props.onOpen();
    },
  };
  const buttons: AnswerButton[] =
    props.stuck !== null
      ? [
          {
            key: "restart",
            label: props.stuck.restarting
              ? gt({ context: "stuck thread restart in progress" })`Restarting`
              : gt({ context: "interrupt a stuck run and send continue" })`Restart`,
            accessibilityLabel: gt`Restart stuck thread`,
            onPress: props.stuck.onRestart,
          },
          {
            key: "dismiss",
            label: gt`Dismiss`,
            accessibilityLabel: gt`Dismiss stuck warning`,
            onPress: () => {
              void Haptics.selectionAsync();
              props.stuck?.onDismiss();
            },
          },
          open,
        ]
      : [...answerButtons, open];

  const { displayTitle, mark } = resolveThreadTitlePresentation(thread.title);
  return (
    <View
      className={props.selected ? "mx-4 my-1.5 bg-subtle" : "mx-4 my-1.5 bg-card"}
      style={[
        { borderRadius: 18, paddingHorizontal: 14, paddingTop: 14, paddingBottom: 12 },
        CARD_SHADOW,
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${thread.title}, ${question}`}
        accessibilityHint={props.accessibilityHint}
        accessibilityActions={props.accessibilityActions}
        onAccessibilityAction={props.onAccessibilityAction}
        className="active:opacity-70"
        onPress={props.onOpen}
        onLongPress={props.onPeek}
      >
        <View className="flex-row items-baseline gap-2">
          <Text
            className="min-w-0 flex-1 font-t3-bold text-foreground"
            style={titleRole}
            numberOfLines={1}
          >
            <ThreadTitleMark mark={mark} /> {displayTitle}
          </Text>
          <Text className="shrink-0 text-foreground-tertiary" style={timeRole}>
            <RelativeTime timestamp={new Date(entry.sinceMs).toISOString()} />
          </Text>
        </View>
        <Text
          className={props.stuck !== null ? "text-danger-foreground" : "text-foreground"}
          style={[bodyRole, { marginTop: 8, marginBottom: 10 }]}
          numberOfLines={3}
        >
          {question}
        </Text>
      </Pressable>
      <AnswerButtonRow
        size="card"
        buttons={buttons}
        disabled={sending || props.stuck?.restarting === true}
        primaryFirst={props.stuck !== null || answerButtons.length > 0}
      />
    </View>
  );
}
