import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  isAwaitingReply,
  latestReplyItemId,
  needsYouAnswers,
} from "@t3tools/client-runtime/personal/needs-you";
import type { EnvironmentId, OrchestrationV2ProjectedTurnItem, ThreadId } from "@t3tools/contracts";
import { useState } from "react";
import { View } from "react-native";

import * as Haptics from "../../../lib/appHaptics";
import { useQuietThreadShell } from "../../../state/entities";
import { environmentThreadDetails } from "../../../state/threads";
import { AnswerButtonRow } from "../../personal/AnswerButtonRow";
import { usePersonalThreadActions } from "./PersonalThreadContext";

const selectLatestReplyId = (
  items: ReadonlyArray<Pick<OrchestrationV2ProjectedTurnItem, "item">>,
) => latestReplyItemId(items);

/**
 * The answers the agent's latest reply offers, as one-tap buttons under it, only while the thread
 * waits on the user. A tap sends the answer as the user's next message, through the same path as
 * the composer; the buttons go away once it is sent.
 */
export function ThreadAnswerButtons(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  /** The reply's turn item id. */
  readonly itemId: string;
  readonly text: string;
}) {
  const actions = usePersonalThreadActions();
  const ref = scopeThreadRef(props.environmentId, props.threadId);
  const shell = useQuietThreadShell(ref);
  const latestId = useAtomValue(
    environmentThreadDetails.timelineVisibleTurnItemsAtom(ref),
    selectLatestReplyId,
  );
  const [sending, setSending] = useState(false);
  const [sentItemId, setSentItemId] = useState<string | null>(null);

  if (actions === null || !actions.canOperate || shell === null) return null;
  if (latestId !== props.itemId || sentItemId === props.itemId || !isAwaitingReply(shell))
    return null;
  const answers = needsYouAnswers(props.text);
  if (answers.length === 0) return null;

  const answer = (sendText: string) => {
    if (sending) return;
    void Haptics.selectionAsync();
    setSending(true);
    void actions.send(sendText).then(
      (sent) => {
        setSending(false);
        if (sent) setSentItemId(props.itemId);
      },
      () => setSending(false),
    );
  };

  return (
    <View className="mt-3">
      <AnswerButtonRow
        size="feed"
        disabled={sending}
        buttons={answers.map((item) => ({
          key: item.label,
          label: item.label,
          onPress: () => answer(item.sendText),
        }))}
      />
    </View>
  );
}
