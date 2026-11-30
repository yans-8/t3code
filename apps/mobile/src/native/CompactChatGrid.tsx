import { useMemo, useRef, useState } from "react";
import { useGT } from "gt-react-native";
import {
  Animated,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  type TextStyle,
  View,
  useAnimatedValue,
  useWindowDimensions,
} from "react-native";
import { Sheet } from "../components/ui/Sheet";
import { type ChatTableBlock, withReferenceDefinitions } from "../lib/markdownDocument";
import { MobileEnrichedMarkdownText } from "./EnrichedMarkdownText";
import type { SelectableMarkdownTextProps } from "./SelectableMarkdownText.types";

const HORIZONTAL_PADDING = 8;
const PINNED_WIDTH_INCREASES = [0, 3, 6, 9, 12] as const;
const NUMBER = /^(?:[<>≈~]\s*)?[+−-]?\s*[$€£¥₹]?\s*\d[\d,.]*(?:\s*(?:%|[\p{L}]{1,6}))?$/u;

export function CompactChatGrid({
  labels,
  table,
  definitions,
  textProps,
}: {
  readonly labels: ReadonlyArray<{
    readonly text: string;
    readonly color: string;
    readonly backgroundColor: string;
  }>;
  readonly table: Extract<ChatTableBlock, { kind: "table" }>;
  readonly definitions: readonly string[];
  readonly textProps: SelectableMarkdownTextProps;
}) {
  const gt = useGT();
  const { width: windowWidth, fontScale } = useWindowDimensions();
  const [measuredWidth, setMeasuredWidth] = useState(0);
  const [pinnedMeasurement, setPinnedMeasurement] = useState<{
    readonly key: string;
    readonly increase: number;
  } | null>(null);
  const [detail, setDetail] = useState<{ readonly row: number; readonly column: number } | null>(
    null,
  );
  const scrollX = useAnimatedValue(0);
  const onScroll = useMemo(
    () =>
      Animated.event([{ nativeEvent: { contentOffset: { x: scrollX } } }], {
        useNativeDriver: true,
      }),
    [scrollX],
  );
  const { textStyle } = textProps;
  const viewport = Math.max(1, measuredWidth || windowWidth - 32);
  const fontSize = textStyle.fontSize;
  const columns = labels.map((label, column) => {
    let longestValue = 0;
    let numeric = true;
    for (const row of table.visibleRows) {
      const value = row[column];
      if (!value) continue;
      longestValue = Math.max(longestValue, value.length);
      numeric = numeric && NUMBER.test(value);
    }
    numeric = numeric && longestValue > 0;
    const longest = Math.max(label.text.length, longestValue);
    const natural = Math.ceil(longest * fontSize * fontScale * 0.64) + HORIZONTAL_PADDING * 2;
    const cap = viewport * (column === 0 ? 0.3 : 0.6);
    return {
      width: Math.min(cap, Math.max(48, natural)),
      numeric,
    };
  });
  const pinnedColumn = columns[0];
  const pinnedText = [labels[0]?.text, ...table.visibleRows.map((row) => row[0])]
    .filter(Boolean)
    .join("\n");
  const pinnedTextStyle = {
    fontFamily: textStyle.fontFamily,
    fontSize,
    lineHeight: textStyle.lineHeight,
    fontWeight: "700",
  } satisfies TextStyle;
  const measurementKey =
    measuredWidth && pinnedColumn && !pinnedColumn.numeric && pinnedColumn.width === viewport * 0.3
      ? JSON.stringify([pinnedColumn.width, fontScale, pinnedTextStyle, pinnedText])
      : null;
  const pinnedIncrease = pinnedMeasurement?.key === measurementKey ? pinnedMeasurement.increase : 0;
  const detailLabel = detail ? labels[detail.column]?.text : undefined;
  const detailRow = detail ? table.visibleRows[detail.row]?.[0] : undefined;
  const detailMarkdown = detail ? table.rows[detail.row]?.[detail.column] : undefined;

  return (
    <View
      onLayout={(event) => setMeasuredWidth(event.nativeEvent.layout.width)}
      style={{
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: textStyle.dividerColor,
        borderRadius: 8,
        overflow: "hidden",
      }}
    >
      <Animated.ScrollView
        horizontal
        bounces={false}
        removeClippedSubviews={false}
        onScroll={onScroll}
        scrollEventThrottle={16}
        showsHorizontalScrollIndicator
        accessibilityLabel={gt("Table grid. Tap a cell to read its full text.")}
      >
        <View className="bg-card">
          {[labels.map((label) => label.text), ...table.visibleRows].map((row, index) => (
            // oxlint-disable-next-line react/no-array-index-key -- Streaming appends rows in source order.
            <View key={index} style={{ flexDirection: "row" }}>
              {columns.map((column, position) => {
                const header = index === 0;
                const label = labels[position]!;
                const markdown = header ? undefined : table.rows[index - 1]?.[position];
                const value = row[position] || (markdown ? gt("Open") : "");
                const cell = (
                  <Text
                    accessibilityRole={header ? "header" : undefined}
                    numberOfLines={header || position === 0 || column.numeric ? undefined : 2}
                    style={{
                      color: header ? label.color : textStyle.color,
                      fontFamily: textStyle.fontFamily,
                      fontSize,
                      lineHeight: textStyle.lineHeight,
                      fontWeight: header || position === 0 ? "700" : "400",
                      textAlign: column.numeric ? "right" : "left",
                      fontVariant: column.numeric ? ["tabular-nums"] : undefined,
                    }}
                  >
                    {value}
                  </Text>
                );
                return (
                  <Animated.View
                    // oxlint-disable-next-line react/no-array-index-key -- Columns use their source positions.
                    key={position}
                    style={{
                      width: column.width + (position === 0 ? pinnedIncrease : 0),
                      borderBottomColor: header ? label.color : textStyle.dividerColor,
                      borderBottomWidth: header ? 2 : StyleSheet.hairlineWidth,
                      borderRightColor: textStyle.dividerColor,
                      borderRightWidth: StyleSheet.hairlineWidth,
                      ...(position === 0
                        ? { zIndex: 1, transform: [{ translateX: scrollX }] }
                        : {}),
                    }}
                  >
                    <View pointerEvents="none" className="absolute inset-0 bg-card" />
                    {markdown ? (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={gt("{column}: {value}", { column: label.text, value })}
                        accessibilityHint={gt("Opens the full cell")}
                        style={styles.value}
                        onPress={() => setDetail({ row: index - 1, column: position })}
                      >
                        {cell}
                      </Pressable>
                    ) : (
                      <View
                        style={[styles.value, header && { backgroundColor: label.backgroundColor }]}
                      >
                        {cell}
                      </View>
                    )}
                  </Animated.View>
                );
              })}
            </View>
          ))}
        </View>
      </Animated.ScrollView>
      {measurementKey && pinnedColumn && pinnedMeasurement?.key !== measurementKey ? (
        <PinnedColumnMeasurement
          key={measurementKey}
          width={pinnedColumn.width}
          text={pinnedText}
          textStyle={pinnedTextStyle}
          onComplete={(increase) => setPinnedMeasurement({ key: measurementKey, increase })}
        />
      ) : null}
      {detail && detailMarkdown && detailLabel ? (
        <Sheet title={detailLabel} onClose={() => setDetail(null)}>
          <ScrollView
            contentInsetAdjustmentBehavior="automatic"
            contentContainerStyle={styles.detail}
          >
            {detail.column !== 0 && detailRow ? (
              <Text style={{ color: textStyle.mutedColor, fontSize, fontWeight: "600" }}>
                {detailRow}
              </Text>
            ) : null}
            <MobileEnrichedMarkdownText
              {...textProps}
              markdown={withReferenceDefinitions(detailMarkdown, definitions)}
            />
          </ScrollView>
        </Sheet>
      ) : null}
    </View>
  );
}

function PinnedColumnMeasurement({
  width,
  text,
  textStyle,
  onComplete,
}: {
  readonly width: number;
  readonly text: string;
  readonly textStyle: TextStyle;
  readonly onComplete: (increase: number) => void;
}) {
  const lineCounts = useRef(new Map<number, number>());
  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={styles.measurement}
    >
      {PINNED_WIDTH_INCREASES.map((increase) => (
        <Text
          key={increase}
          style={[
            textStyle,
            {
              width: Math.max(
                1,
                width + increase - HORIZONTAL_PADDING * 2 - StyleSheet.hairlineWidth,
              ),
            },
          ]}
          onTextLayout={({ nativeEvent }) => {
            const counts = lineCounts.current;
            counts.set(increase, nativeEvent.lines.length);
            if (counts.size !== PINNED_WIDTH_INCREASES.length) return;
            // Keep the narrowest width that removes the most wrapped lines.
            const fewestLines = Math.min(...counts.values());
            onComplete(
              PINNED_WIDTH_INCREASES.find((option) => counts.get(option) === fewestLines) ?? 0,
            );
          }}
        >
          {text}
        </Text>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  value: { flex: 1, paddingHorizontal: HORIZONTAL_PADDING, paddingVertical: 5 },
  measurement: { position: "absolute", opacity: 0 },
  detail: { paddingHorizontal: 20, paddingVertical: 14, gap: 8 },
});
