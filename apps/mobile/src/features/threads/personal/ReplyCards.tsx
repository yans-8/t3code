import { useAtomValue } from "@effect/atom-react";
import { formatDiffCount } from "@t3tools/client-runtime/diff-count";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { changedFilesCard } from "@t3tools/client-runtime/personal/reply-cards";
import { EnvironmentId, ThreadId, type RunId } from "@t3tools/contracts";
import { useNavigation } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { useMemo, type ReactNode } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import * as Haptics from "../../../lib/appHaptics";
import { scopedThreadKey } from "../../../lib/scopedEntities";
import { environmentThreadDetails } from "../../../state/threads";
import { MarkdownImageAvailableWidthContext } from "../ThreadMarkdownImage";
import { getReviewSectionIdForCheckpoint } from "../../review/reviewModel";
import { setReviewSelectedSectionId } from "../../review/reviewState";
import { REPLY_LINK_CARD_SHADOW } from "./LinkPreviewCard";

const CARD_STYLE = [
  { borderRadius: 18, borderCurve: "continuous" as const },
  REPLY_LINK_CARD_SHADOW,
];
const BAR_WIDTH = 44;

/**
 * Under a finished reply: each file its turn changed with +/− counts and a change bar. Reads the
 * turn's checkpoint summary the thread already holds; a tap opens that turn in Review.
 */
export function ReplyFilesChangedCard(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly runId: RunId;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const { environmentId, threadId, runId } = props;
  const ref = useMemo(() => scopeThreadRef(environmentId, threadId), [environmentId, threadId]);
  const summary = useAtomValue(environmentThreadDetails.checkpointSummariesAtom(ref), (summaries) =>
    summaries.findLast((candidate) => candidate.runId === runId),
  );
  const card = useMemo(() => (summary ? changedFilesCard(summary) : null), [summary]);
  if (!summary || !card) return null;
  const openReview = () => {
    void Haptics.selectionAsync();
    setReviewSelectedSectionId(
      scopedThreadKey(environmentId, threadId),
      getReviewSectionIdForCheckpoint(summary),
    );
    navigation.navigate("ThreadReview", {
      environmentId: EnvironmentId.make(String(environmentId)),
      threadId: ThreadId.make(String(threadId)),
    });
  };
  const count = card.totals.count;
  return (
    <View className="my-1.5 border border-border bg-card px-3 py-2.5" style={CARD_STYLE}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`Review ${{ count }} changed files`}
        className="min-h-11 flex-row items-center gap-2 active:opacity-70"
        onPress={openReview}
      >
        <SymbolView name="doc.text" size={15} tintColorClassName="accent-foreground-muted" />
        <Text className="min-w-0 flex-1 font-t3-medium text-sm text-foreground" numberOfLines={1}>
          {count === 1 ? gt`1 file changed` : gt`${{ count }} files changed`}
        </Text>
        <Text className="text-xs tabular-nums text-adaptive-emerald-700-300">
          +{formatDiffCount(card.totals.additions)}
        </Text>
        <Text className="text-xs tabular-nums text-adaptive-rose-700-300">
          −{formatDiffCount(card.totals.deletions)}
        </Text>
        <SymbolView name="chevron.right" size={11} tintColorClassName="accent-foreground-muted" />
      </Pressable>
      {card.files.map((file) => (
        <Pressable
          key={file.path}
          accessibilityRole="button"
          accessibilityLabel={gt`${{ name: file.name }}, ${{ additions: file.additions }} added, ${{ deletions: file.deletions }} removed`}
          className="min-h-11 flex-row items-center gap-2 border-t border-border/60 active:opacity-70"
          onPress={openReview}
        >
          <View className="min-w-0 flex-1">
            <Text className="font-t3-medium text-xs text-foreground" numberOfLines={1}>
              {file.name}
            </Text>
            {file.folder ? (
              <Text className="text-2xs text-foreground-muted" numberOfLines={1}>
                {file.folder}
              </Text>
            ) : null}
          </View>
          <Text className="text-xs tabular-nums text-adaptive-emerald-700-300">
            {file.additions > 0 ? `+${formatDiffCount(file.additions)}` : ""}
          </Text>
          <Text className="text-xs tabular-nums text-adaptive-rose-700-300">
            {file.deletions > 0 ? `−${formatDiffCount(file.deletions)}` : ""}
          </Text>
          <View
            accessible={false}
            className="h-1.5 flex-row overflow-hidden rounded-full bg-subtle"
            style={{ width: BAR_WIDTH }}
          >
            <View
              className="bg-adaptive-emerald-600-400"
              style={{ width: BAR_WIDTH * file.additionShare }}
            />
            <View
              className="bg-adaptive-rose-600-400"
              style={{ width: BAR_WIDTH * file.deletionShare }}
            />
          </View>
        </Pressable>
      ))}
      {card.hiddenCount > 0 ? (
        <Pressable
          accessibilityRole="button"
          className="min-h-11 justify-center border-t border-border/60 active:opacity-70"
          onPress={openReview}
        >
          <Text className="text-xs text-foreground-muted">
            {gt`and ${{ count: card.hiddenCount }} more`}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const THUMBNAIL_SIZE = 104;

/**
 * Screenshots a reply names by path, as a strip of thumbnails. Each thumbnail is the app's own
 * markdown image, so a tap opens the same full-screen viewer and gallery as an embedded image.
 */
export function ReplyImageStrip(props: {
  readonly paths: ReadonlyArray<string>;
  readonly renderThumbnail: (path: string) => ReactNode;
}) {
  const gt = useGT();
  const count = props.paths.length;
  if (count === 0) return null;
  return (
    <View className="my-1.5 gap-1.5">
      <Text className="font-t3-medium text-xs text-foreground-muted">
        {count === 1 ? gt`1 screenshot` : gt`${{ count }} screenshots`}
      </Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} nestedScrollEnabled>
        <View className="flex-row gap-2">
          {props.paths.map((path) => (
            <View
              key={path}
              className="overflow-hidden border border-border bg-subtle"
              style={{
                width: THUMBNAIL_SIZE,
                height: THUMBNAIL_SIZE,
                borderRadius: 12,
                borderCurve: "continuous",
              }}
            >
              <MarkdownImageAvailableWidthContext value={THUMBNAIL_SIZE}>
                {props.renderThumbnail(path)}
              </MarkdownImageAvailableWidthContext>
            </View>
          ))}
        </View>
      </ScrollView>
    </View>
  );
}
