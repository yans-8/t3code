import type { ThreadTitleMark as Mark } from "@t3tools/shared/threadTitleIcon";
import type { ReactNode } from "react";
import { View, type TextProps } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { THREAD_TITLE_MARK_SIZE, ThreadTitleMark } from "../../components/ThreadTitleMark";
import { cn } from "../../lib/cn";
import type {
  ThreadRowPreview,
  ThreadRowPreviewTone,
  ThreadTileState,
} from "./personal-thread-row-preview";

/** The type ramp from the Duo redesign: row title, preview and time, full and sidebar sizes. */
const ROW_TYPE = {
  regular: { tile: 38, radius: 11, title: 16.5, titleLine: 21, preview: 14.5, previewLine: 19 },
  compact: { tile: 30, radius: 9, title: 14.5, titleLine: 19, preview: 12.5, previewLine: 16 },
} as const;
const TIME_SIZE = 13;

const PREVIEW_TONE_CLASS_NAME: Record<ThreadRowPreviewTone, string> = {
  needsYou: "font-t3-semibold text-warning-foreground",
  running: "font-t3-medium text-primary",
  danger: "font-t3-medium text-danger-foreground",
  warning: "font-t3-medium text-warning-foreground",
  done: "font-t3-medium text-adaptive-emerald-700-300",
  muted: "font-t3-medium",
};

/**
 * A thread's emoji on a soft tile that carries its state: a thin accent ring partly around it
 * while it runs, a small amber dot at its corner while it waits on you.
 */
export function ThreadStatusTile(props: {
  readonly mark: Mark;
  readonly state: ThreadTileState;
  readonly compact: boolean;
  /** The row's background, which the amber dot's outline cuts out of the tile. */
  readonly surfaceColor: string;
}) {
  const type = props.compact ? ROW_TYPE.compact : ROW_TYPE.regular;
  const markScale = props.compact ? 0.8 : 1;
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      pointerEvents="none"
      className="shrink-0 items-center justify-center bg-grouped-card"
      style={{ width: type.tile, height: type.tile, borderRadius: type.radius }}
    >
      <View
        style={{
          width: THREAD_TITLE_MARK_SIZE,
          height: THREAD_TITLE_MARK_SIZE,
          transform: [{ scale: markScale }],
        }}
      >
        <ThreadTitleMark mark={props.mark} />
      </View>
      {props.state === "running" ? (
        <View
          testID="thread-tile-running-ring"
          className="border-primary"
          style={{
            position: "absolute",
            top: -3,
            right: -3,
            bottom: -3,
            left: -3,
            borderRadius: type.radius + 3,
            borderWidth: 2,
            borderRightColor: "transparent",
            borderBottomColor: "transparent",
          }}
        />
      ) : props.state === "needsYou" ? (
        <View
          testID="thread-tile-needs-you-dot"
          className="bg-warning-foreground"
          style={{
            position: "absolute",
            // An 11pt dot at the corner, outlined in the row's color so it reads as cut out.
            top: props.compact ? -5 : -5.5,
            right: props.compact ? -5 : -5.5,
            width: props.compact ? 15 : 16,
            height: props.compact ? 15 : 16,
            borderRadius: 8,
            borderWidth: 2.5,
            borderColor: props.surfaceColor,
          }}
        />
      ) : null}
    </View>
  );
}

/**
 * The personal shell's thread row: tile, then the title with its time on one line and what is
 * happening now on the next.
 */
export function PersonalThreadRowBody(props: {
  readonly compact: boolean;
  readonly tile: ReactNode;
  readonly title: string;
  readonly titleClassName: string;
  readonly titleDimmed: boolean;
  readonly mutedClassName: string;
  readonly tertiaryClassName: string;
  /** Indicators that sit just before the time, such as pin or queued messages. */
  readonly indicators?: ReactNode;
  /** The time, a ticking duration, or a snooze wake time; text styling is applied here. */
  readonly time?: ReactNode;
  /** A non-text trailing element in the time slot, such as a Woke button. */
  readonly trailing?: ReactNode;
  readonly preview: ThreadRowPreview;
  /** Replaces the preview's tone color, as on a selected row. */
  readonly previewToneClassName?: string;
  readonly belowPreview?: ReactNode;
  readonly onTitleTextLayout?: TextProps["onTextLayout"];
}) {
  const type = props.compact ? ROW_TYPE.compact : ROW_TYPE.regular;
  const { preview } = props;
  const hasPreview = preview.label !== null || preview.detail !== null;
  return (
    <View
      className={cn("flex-row gap-3", hasPreview ? "items-start" : "items-center")}
      style={props.compact ? { gap: 10 } : undefined}
    >
      {props.tile}
      <View
        className="min-w-0 flex-1"
        style={hasPreview ? undefined : { minHeight: type.tile, justifyContent: "center" }}
      >
        <View className="flex-row items-center gap-2">
          <Text
            className={cn(
              "min-w-0 flex-1 font-t3-semibold",
              props.titleClassName,
              props.titleDimmed && "opacity-55",
            )}
            numberOfLines={1}
            ellipsizeMode="tail"
            style={{ fontSize: type.title, lineHeight: type.titleLine }}
            onTextLayout={props.onTitleTextLayout}
          >
            {props.title}
          </Text>
          {props.indicators}
          {props.time ? (
            <Text
              className={cn("shrink-0 tabular-nums", props.tertiaryClassName)}
              numberOfLines={1}
              style={{ fontSize: TIME_SIZE, lineHeight: type.titleLine }}
            >
              {props.time}
            </Text>
          ) : null}
          {props.trailing}
        </View>
        {hasPreview ? (
          <Text
            className={props.mutedClassName}
            numberOfLines={1}
            ellipsizeMode="tail"
            style={{ fontSize: type.preview, lineHeight: type.previewLine, marginTop: 2 }}
          >
            {preview.label !== null ? (
              <Text
                className={
                  props.previewToneClassName ??
                  (preview.tone === null ? undefined : PREVIEW_TONE_CLASS_NAME[preview.tone])
                }
                style={{ fontSize: type.preview, lineHeight: type.previewLine }}
              >
                {preview.label}
              </Text>
            ) : null}
            {preview.label !== null && preview.detail !== null ? " · " : null}
            {preview.detail}
          </Text>
        ) : null}
        {props.belowPreview}
      </View>
    </View>
  );
}
