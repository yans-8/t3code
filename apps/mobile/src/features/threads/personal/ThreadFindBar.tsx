import { useGT } from "gt-react-native";
import { useEffect, useEffectEvent, useState } from "react";
import { Keyboard, TextInput, View } from "react-native";
import { MessageId, type EnvironmentId, type ThreadId } from "@t3tools/contracts";
import { findThreadSearchOccurrences } from "@t3tools/shared/threadSearch";
import { AppText } from "../../../components/ui/AppText";
import { IconButton } from "../../../components/ui/IconButton";
import { type ThreadFeedEntry, isThreadFindTarget } from "../../../lib/threadActivity";
import { orchestrationEnvironment } from "../../../state/orchestration";
import { useEnvironmentQuery } from "../../../state/query";
import { finishThreadMessageJump, requestThreadMessageJump } from "../threadMessageJump";

export function ThreadFindBar(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly threadKey: string;
  readonly top: number;
  readonly feed: ReadonlyArray<ThreadFeedEntry>;
  readonly captureReturn: () => () => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const [restorePosition] = useState(() => props.captureReturn());
  const [input, setInput] = useState("");
  const [selection, setSelection] = useState({ query: "", index: 0 });
  const { query, index } = selection;
  const result = useEnvironmentQuery(
    query && query === input.trim()
      ? orchestrationEnvironment.threadFind({
          environmentId: props.environmentId,
          input: { threadId: props.threadId, query, index },
        })
      : null,
  );
  const answer = result.successResult?.value;
  const match = answer?.match;
  const id = match?.entryId ?? null;
  const row = id ? props.feed.find((entry) => isThreadFindTarget(entry, id)) : null;
  const jump = useEffectEvent((target: string) =>
    requestThreadMessageJump(props.threadKey, MessageId.make(target)),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- locates the selected host result in the virtualized native transcript, including earlier pages
  useEffect(() => {
    if (match) jump(match.entryId);
  }, [match]);
  const close = () => {
    finishThreadMessageJump(props.threadKey);
    Keyboard.dismiss();
    props.onClose();
    restorePosition();
  };
  const submit = () => {
    const next = input.trim();
    if (!next) return;
    Keyboard.dismiss();
    if (next === query && result.error) result.refresh();
    else setSelection({ query: next, index: 0 });
  };
  const count = answer?.totalMatches ?? 0;
  const move = (by: number) => {
    if (count > 0 && answer)
      setSelection({ query, index: (answer.activeIndex + by + count) % count });
  };
  const text =
    row?.type === "message"
      ? row.message.text
      : row?.type === "activity-group"
        ? row.activities
            .find(
              (activity) =>
                activity.projectedItem.item.id === id ||
                (activity.workEntry.questionAnswer &&
                  id === `async-answer:${activity.workEntry.questionAnswer.requestId}`),
            )
            ?.getCopyText()
        : null;
  const offset =
    text && match ? findThreadSearchOccurrences(text, query)[match.occurrence] : undefined;
  return (
    <View
      style={{ top: props.top }}
      className="absolute inset-x-2 z-50 rounded-xl border border-border bg-card px-2 py-1"
    >
      <View className="flex-row items-center">
        <TextInput
          autoFocus
          autoCorrect={false}
          autoCapitalize="none"
          maxLength={200}
          accessibilityLabel={gt("Find in thread")}
          placeholder={gt("Find in thread")}
          returnKeyType="search"
          value={input}
          onChangeText={setInput}
          onSubmitEditing={submit}
          className="min-h-11 min-w-0 flex-1 px-1 text-base text-foreground"
          placeholderTextColorClassName="accent-placeholder"
        />
        <IconButton
          icon="magnifyingglass"
          accessibilityLabel={gt("Search")}
          onPress={submit}
          disabled={!input.trim()}
        />
        <IconButton
          icon="chevron.up"
          accessibilityLabel={gt("Previous match")}
          onPress={() => move(-1)}
          disabled={count < 2}
        />
        <IconButton
          icon="chevron.down"
          accessibilityLabel={gt("Next match")}
          onPress={() => move(1)}
          disabled={count < 2}
        />
        <IconButton
          icon="xmark"
          accessibilityLabel={gt("Close find and return to reading")}
          onPress={close}
        />
      </View>
      {result.error || result.isPending || answer ? (
        <AppText
          accessibilityLiveRegion="polite"
          className="px-1 pb-1 text-xs text-foreground-muted"
        >
          {result.error ??
            (result.isPending
              ? gt("Searching…")
              : count && answer
                ? gt("{current} of {total}", { current: answer.activeIndex + 1, total: count })
                : gt("No matches"))}
        </AppText>
      ) : null}
      {text && offset !== undefined ? (
        <AppText numberOfLines={3} className="px-1 pb-1 text-sm text-foreground">
          {text.slice(Math.max(0, offset - 42), offset)}
          <AppText className="bg-warning-subtle font-t3-semibold">
            {text.slice(offset, offset + query.length)}
          </AppText>
          {text.slice(offset + query.length, offset + query.length + 70)}
        </AppText>
      ) : null}
    </View>
  );
}
