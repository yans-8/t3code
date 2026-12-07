import { resolveMessageActions } from "@t3tools/client-runtime/personal/message-actions";
import { formatSelectionQuote } from "@t3tools/client-runtime/personal/quote-reply";
import { useGT } from "gt-react-native";
import { Platform, ScrollView } from "react-native";

import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListSection } from "../../../components/ui/ListSection";
import { Sheet } from "../../../components/ui/Sheet";
import { copyTextWithHaptic } from "../../../lib/copyTextWithHaptic";
import {
  setPinnedReply,
  toggleStarredMessage,
  usePinnedReply,
  useStarredMessages,
} from "./deviceMarks";
import type { MessageActionTarget, PersonalThreadActions } from "./PersonalThreadContext";

/**
 * What a long-press on a message offers, the actions its hover row has on the Mac: Copy, Reply
 * (quotes the message into the composer), Pin to the top of the thread, Read aloud and Star.
 * Nothing here sends; Reply only fills the composer.
 */
export function MessageActionSheet(props: {
  readonly target: MessageActionTarget;
  readonly thread: PersonalThreadActions;
  readonly reading: boolean;
  readonly onReadAloud: (target: MessageActionTarget) => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const { target, thread } = props;
  const pinnedItemId = usePinnedReply(thread.threadKey);
  const starred = useStarredMessages(
    Platform.OS === "ios" ? "" : thread.environmentId,
    Platform.OS === "ios" ? "" : thread.threadId,
  ).has(target.messageId);
  const pinned = pinnedItemId === target.itemId;
  const actions = resolveMessageActions({
    role: target.role,
    streaming: target.streaming,
    hasText: target.text.trim().length > 0,
    canReplyToResponse: thread.canOperate,
    assistantMessageItem: target.role === "assistant",
    canSpeak: true,
    canStar: Platform.OS !== "ios",
    onTableRow: false,
  });
  const run = (action: () => void) => {
    props.onClose();
    action();
  };
  return (
    <Sheet title={gt`Message`} onClose={props.onClose}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{ padding: 20 }}
      >
        <ListSection>
          {actions.includes("copy") ? (
            <ListActionRow
              icon="doc.on.doc"
              label={gt`Copy`}
              onPress={() => run(() => copyTextWithHaptic(target.text))}
            />
          ) : null}
          {actions.includes("reply") && thread.canOperate ? (
            <ListActionRow
              icon="arrow.uturn.backward"
              label={gt({ context: "verb, quote the message in a reply" })`Reply`}
              description={gt`Quotes this message in the composer`}
              onPress={() =>
                run(() => {
                  const quote = formatSelectionQuote(target.text);
                  if (quote !== null) thread.quoteIntoComposer(quote);
                })
              }
            />
          ) : null}
          {actions.includes("pin") ? (
            <ListActionRow
              icon={pinned ? "pin.slash" : "pin"}
              label={pinned ? gt`Unpin` : gt`Pin to top`}
              onPress={() =>
                run(() => setPinnedReply(thread.threadKey, pinned ? null : target.itemId))
              }
            />
          ) : null}
          {actions.includes("read-aloud") ? (
            <ListActionRow
              icon={{ ios: props.reading ? "stop.fill" : "speaker.wave.2", android: "chat" }}
              label={props.reading ? gt`Stop reading` : gt`Read aloud`}
              onPress={() => run(() => props.onReadAloud(target))}
            />
          ) : null}
          {actions.includes("star") ? (
            <ListActionRow
              icon={starred ? "star.fill" : "star"}
              label={starred ? gt`Unstar` : gt({ context: "verb, mark a message" })`Star`}
              onPress={() =>
                run(() =>
                  toggleStarredMessage(thread.environmentId, thread.threadId, target.messageId),
                )
              }
            />
          ) : null}
        </ListSection>
      </ScrollView>
    </Sheet>
  );
}
