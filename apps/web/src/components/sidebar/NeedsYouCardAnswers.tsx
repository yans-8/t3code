import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  isAwaitingReply,
  needsYouAnswers,
  needsYouQuestionText,
} from "@t3tools/client-runtime/personal/needs-you";
import {
  latestAssistantReplyText,
  quickReplySendText,
} from "@t3tools/client-runtime/personal/quick-replies";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { OrchestrationV2ProjectedTurnItem } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { useGT } from "gt-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { newMessageId } from "~/lib/utils";
import { environmentThreadDetails, threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { AnswerButtonRow, answerShortcutIndex } from "../chat/AnswerButtonRow";
import { toastManager } from "../ui/toast";

const NO_ITEMS_ATOM = Atom.make<ReadonlyArray<OrchestrationV2ProjectedTurnItem>>(
  Object.freeze([]),
).pipe(Atom.withLabel("needs-you-card-items:none"));
const selectReplyText = (items: ReadonlyArray<Pick<OrchestrationV2ProjectedTurnItem, "item">>) =>
  latestAssistantReplyText(items);

/**
 * A Needs you card's question and answers: what the agent asked, in its own words, and the answers
 * its reply offers as buttons, so most items are answered without opening the thread. The reply is
 * read only while the card is on screen and the thread waits on a reply; nothing is generated.
 */
export function NeedsYouCardAnswers(props: {
  readonly thread: EnvironmentThreadShell;
  /** Whether the card is on screen; off screen it reads nothing. */
  readonly visible: boolean;
  /** Shown when the reply asks nothing quotable, such as "Approve a command". */
  readonly fallback: string | null;
  readonly fallbackClassName?: string;
}) {
  const gt = useGT();
  const { thread } = props;
  const ref = scopeThreadRef(thread.environmentId, thread.id);
  const awaitingReply = isAwaitingReply(thread);
  // The server sends the question and answers on the shell row, so the card never loads the
  // thread's transcript. Older servers omit it; then the card reads the reply while on screen.
  const preview = thread.awaitingReplyPreview;
  const replyText = useAtomValue(
    props.visible && awaitingReply && preview == null
      ? environmentThreadDetails.visibleTurnItemsAtom(ref)
      : NO_ITEMS_ATOM,
    selectReplyText,
  );
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn, { reportFailure: false });
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  const answers =
    sent || !awaitingReply
      ? []
      : preview != null
        ? preview.answers.map((label) => ({ label, sendText: quickReplySendText(label) }))
        : needsYouAnswers(replyText);
  const question =
    awaitingReply && answers.length > 0
      ? preview != null
        ? preview.question
        : needsYouQuestionText(replyText)
      : null;
  const line = question ?? props.fallback;

  const send = (text: string) => {
    if (sending) return;
    setSending(true);
    void startTurn({
      environmentId: thread.environmentId,
      input: {
        threadId: thread.id,
        message: { messageId: newMessageId(), role: "user", text, attachments: [] },
        modelSelection: thread.modelSelection,
        runtimeMode: thread.runtimeMode,
        interactionMode: thread.interactionMode,
        dispatchMode: "queue",
        createdAt: new Date().toISOString(),
      },
    }).then(
      (result) => {
        setSending(false);
        if (result._tag === "Failure") {
          toastManager.add({ type: "error", title: gt`Could not send the answer` });
          return;
        }
        setSent(true);
      },
      () => {
        setSending(false);
        toastManager.add({ type: "error", title: gt`Could not send the answer` });
      },
    );
  };

  const sendOnShortcut = useEffectEvent((text: string) => {
    send(text);
  });
  const answerCount = answers.length;
  const sendTexts = answers.map((answer) => answer.sendText).join("\u0000");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- number keys press a card's buttons while focus is on that card
  useEffect(() => {
    if (answerCount === 0) return;
    const root = rootRef.current?.closest("[data-needs-you-row]");
    if (!root) return;
    const texts = sendTexts.split("\u0000");
    const onKeyDown = (event: Event) => {
      if (!(event instanceof KeyboardEvent)) return;
      const index = answerShortcutIndex(event, answerCount);
      if (index === null) return;
      event.preventDefault();
      event.stopPropagation();
      sendOnShortcut(texts[index]!);
    };
    root.addEventListener("keydown", onKeyDown);
    return () => root.removeEventListener("keydown", onKeyDown);
  }, [answerCount, rootRef, sendTexts]);

  if (line === null && answers.length === 0) return null;
  return (
    <div ref={rootRef} className="min-w-0">
      {line !== null ? (
        <p
          className={
            question !== null
              ? "mt-0.5 line-clamp-2 text-xs text-sidebar-foreground/85"
              : (props.fallbackClassName ?? "mt-0.5 truncate text-xs text-secondary-label")
          }
        >
          {line}
        </p>
      ) : null}
      {answers.length > 0 ? (
        <AnswerButtonRow
          className="mt-2"
          size="card"
          shortcuts
          disabled={sending}
          buttons={answers.map((answer) => ({
            key: answer.label,
            label: answer.label,
            onPress: () => send(answer.sendText),
          }))}
        />
      ) : null}
    </div>
  );
}
