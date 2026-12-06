import { formatTranscriptOffset } from "@t3tools/client-runtime/personal/live-voice-transcript";
import type { VoiceTranscript } from "@t3tools/contracts";
import { useGT, plural, part } from "gt-react-native";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";

/**
 * A live voice session's saved transcript: one collapsed line in the thread that opens to every
 * line with its time into the session. Display only: nothing here was sent to the agent.
 */
export function VoiceTranscriptRow(props: {
  readonly transcript: VoiceTranscript;
  readonly expanded: boolean;
  readonly onToggle: () => void;
}) {
  const gt = useGT();
  const { transcript } = props;
  const summary = [
    gt`Voice transcript`,
    gt`${plural({ count: transcript.lines.length }, { one: part`${{ count: transcript.lines.length }} line`, other: part`${{ count: transcript.lines.length }} lines` })}`,
    formatTranscriptOffset(transcript.durationMs),
  ].join(" · ");
  return (
    <View className="py-1">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={summary}
        accessibilityState={{ expanded: props.expanded }}
        onPress={props.onToggle}
        className="min-h-9 flex-row items-center gap-2 active:opacity-70"
      >
        <SymbolView name="headphones" size={13} tintColorClassName="accent-foreground-secondary" />
        <Text className="shrink text-sm text-foreground-secondary" numberOfLines={1}>
          {summary}
        </Text>
        <SymbolView
          name={props.expanded ? "chevron.down" : "chevron.right"}
          size={11}
          tintColorClassName="accent-foreground-secondary"
        />
      </Pressable>
      {props.expanded ? (
        <View className="gap-1 pb-1 pl-5">
          {transcript.lines.map((line, index) => (
            <Text
              // Saved lines never change or reorder.
              // oxlint-disable-next-line react/no-array-index-key -- transcript lines have no id
              key={index}
              selectable
              className="text-sm text-foreground"
            >
              <Text
                className="text-xs text-foreground-secondary"
                style={{ fontVariant: ["tabular-nums"] }}
              >
                {formatTranscriptOffset(line.atMs)}{" "}
              </Text>
              <Text className="font-t3-medium text-xs text-foreground-secondary">
                {line.speaker === "user" ? gt`You` : gt({ context: "live voice speaker" })`Voice`}
                {"  "}
              </Text>
              {line.text}
            </Text>
          ))}
        </View>
      ) : null}
    </View>
  );
}
