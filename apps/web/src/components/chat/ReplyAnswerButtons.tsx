import { useAtomValue } from "@effect/atom-react";
import {
  isAwaitingReply,
  latestReplyItemId,
  needsYouAnswers,
} from "@t3tools/client-runtime/personal/needs-you";
import type { OrchestrationV2ProjectedTurnItem, ScopedThreadRef } from "@t3tools/contracts";
import { createContext, use, useEffect, useRef, useState } from "react";

import { useThreadShell } from "../../state/entities";
import { environmentThreadDetails } from "../../state/threads";
import { AnswerButtonRow, answerShortcutIndex, answerShortcutTarget } from "./AnswerButtonRow";

/** How a reply's answer buttons reach the conversation's composer. */
export interface ReplyAnswerTarget {
  /** Sends `text` as the user's reply; false when the composer holds a draft or cannot send. */
  readonly send: (text: string) => boolean;
  readonly isPromptEmpty: () => boolean;
  /** The main conversation answers number keys pressed outside any conversation column. */
  readonly primary: boolean;
}

export const ReplyAnswerContext = createContext<ReplyAnswerTarget | null>(null);

const selectLatestReplyId = (
  items: ReadonlyArray<Pick<OrchestrationV2ProjectedTurnItem, "item">>,
) => latestReplyItemId(items);

/**
 * The answers the agent's latest reply offers, as buttons under it, only while the thread waits
 * on the user. A press, or its number key, sends the answer through the composer; the buttons go
 * away once it is sent. Answers come from the reply's own wording; nothing is generated.
 */
export function ReplyAnswerButtons(props: {
  readonly threadRef: ScopedThreadRef;
  readonly itemId: string;
  readonly text: string;
}) {
  const target = use(ReplyAnswerContext);
  const shell = useThreadShell(props.threadRef);
  const latestId = useAtomValue(
    environmentThreadDetails.timelineVisibleTurnItemsAtom(props.threadRef),
    selectLatestReplyId,
  );
  const [sentItemId, setSentItemId] = useState<string | null>(null);
  const rowRef = useRef<HTMLDivElement>(null);

  const shown =
    target !== null &&
    shell !== null &&
    latestId === props.itemId &&
    sentItemId !== props.itemId &&
    isAwaitingReply(shell);
  const answers = shown ? needsYouAnswers(props.text) : [];

  const answer = (sendText: string) => {
    if (target?.send(sendText)) setSentItemId(props.itemId);
  };

  const answerCount = answers.length;
  const sendTexts = answers.map((item) => item.sendText).join("\u0000");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- number keys press the buttons only while they show
  useEffect(() => {
    if (answerCount === 0 || target === null) return;
    const texts = sendTexts.split("\u0000");
    const onKeyDown = (event: KeyboardEvent) => {
      const index = answerShortcutIndex(event, answerCount);
      if (index === null) return;
      const where = answerShortcutTarget(event.target);
      if (where === "popup") return;
      // A focused Needs you card answers its own thread.
      if (event.target instanceof Element && event.target.closest("[data-needs-you-row]")) return;
      const ownColumn = rowRef.current?.closest("[data-chat-column]") ?? null;
      const eventColumn =
        event.target instanceof Element ? event.target.closest("[data-chat-column]") : null;
      if (eventColumn !== null ? eventColumn !== ownColumn : !target.primary) return;
      if (where === "editable") {
        // Only this conversation's composer, and only while it is empty.
        const editable = event.target as Element;
        if (editable.closest("[data-chat-composer-form]") === null || !target.isPromptEmpty()) {
          return;
        }
      }
      event.preventDefault();
      event.stopPropagation();
      if (target.send(texts[index]!)) setSentItemId(props.itemId);
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [answerCount, sendTexts, target, props.itemId]);

  if (answers.length === 0) return null;
  return (
    <div ref={rowRef} className="mt-3">
      <AnswerButtonRow
        shortcuts
        buttons={answers.map((item) => ({
          key: item.label,
          label: item.label,
          onPress: () => answer(item.sendText),
        }))}
      />
    </div>
  );
}
