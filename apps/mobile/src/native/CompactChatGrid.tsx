import { use, useMemo, useRef, useState } from "react";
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
import Reanimated, {
  measure,
  useAnimatedRef,
  useAnimatedStyle,
  useSharedValue,
} from "react-native-reanimated";
import { Sheet } from "../components/ui/Sheet";
import { ChatTableStickyContext, chatTableHeaderOffset } from "./chatTableSticky";
import {
  type ChatTableBlock,
  chatTableRowQuote,
  withReferenceDefinitions,
} from "../lib/markdownDocument";
import { ChatTableRowMenu } from "./ChatTableRowMenu";
import { MobileEnrichedMarkdownText } from "./EnrichedMarkdownText";
import type { SelectableMarkdownTextProps } from "./SelectableMarkdownText.types";

const HORIZONTAL_PADDING = 8;
const PINNED_WIDTH_INCREASES = [0, 3, 6, 9, 12] as const;
// Longest values per column measured for width; character count only shortlists them.
const MEASURED_VALUES_PER_COLUMN = 6;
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
  const headerTextStyle = {
    fontFamily: textStyle.fontFamily,
    fontSize,
    lineHeight: textStyle.lineHeight,
    fontWeight: "700",
  } satisfies TextStyle;
  const columnStats = labels.map((label, column) => {
    let longestValue = 0;
    let numeric = true;
    const values = new Set<string>();
    for (const row of table.visibleRows) {
      const value = row[column];
      if (!value) continue;
      longestValue = Math.max(longestValue, value.length);
      numeric = numeric && NUMBER.test(value);
      values.add(value);
    }
    numeric = numeric && longestValue > 0;
    // Headers wrap between words, so only their longest word has to fit.
    const headerWords = label.text.split(/\s+/).filter(Boolean);
    const longestHeaderWord = Math.max(0, ...headerWords.map((word) => word.length));
    const candidates = [...values]
      .sort((a, b) => b.length - a.length)
      .slice(0, MEASURED_VALUES_PER_COLUMN);
    return { numeric, longestValue, longestHeaderWord, headerWords, candidates };
  });
  const measureSpec = columnStats.map((stats, column) => ({
    header: stats.headerWords,
    values: stats.candidates,
    valueStyle: {
      fontFamily: textStyle.fontFamily,
      fontSize,
      lineHeight: textStyle.lineHeight,
      fontWeight: column === 0 ? "700" : "400",
      fontVariant: stats.numeric ? ["tabular-nums"] : undefined,
    } satisfies TextStyle,
  }));
  const widthKey = JSON.stringify([fontScale, headerTextStyle, measureSpec]);
  const [measuredWidths, setMeasuredWidths] = useState<{
    readonly key: string;
    readonly widths: readonly number[];
  } | null>(null);
  // While rows stream in, keep the last measured widths until the new ones arrive.
  const textWidths =
    measuredWidths && measuredWidths.widths.length === labels.length ? measuredWidths.widths : null;
  const columns = columnStats.map((stats, column) => {
    const estimate = Math.ceil(
      Math.max(stats.longestHeaderWord, stats.longestValue) * fontSize * fontScale * 0.6,
    );
    const natural = Math.ceil(textWidths?.[column] ?? estimate) + HORIZONTAL_PADDING * 2 + 1;
    const cap = viewport * (column === 0 ? 0.3 : 0.6);
    return {
      width: Math.min(cap, Math.max(40, natural)),
      numeric: stats.numeric,
    };
  });
  const pinnedColumn = columns[0];
  const pinnedText = [labels[0]?.text, ...table.visibleRows.map((row) => row[0])]
    .filter(Boolean)
    .join("\n");
  const pinnedTextStyle = headerTextStyle;
  const measurementKey =
    measuredWidth && pinnedColumn && !pinnedColumn.numeric && pinnedColumn.width === viewport * 0.3
      ? JSON.stringify([pinnedColumn.width, fontScale, pinnedTextStyle, pinnedText])
      : null;
  const pinnedIncrease = pinnedMeasurement?.key === measurementKey ? pinnedMeasurement.increase : 0;
  const detailLabel = detail ? labels[detail.column]?.text : undefined;
  const detailRow = detail ? table.visibleRows[detail.row]?.[0] : undefined;
  const detailMarkdown = detail ? table.rows[detail.row]?.[detail.column] : undefined;

  const sticky = use(ChatTableStickyContext);
  const tableRef = useAnimatedRef<View>();
  const headerHeight = useSharedValue(0);
  // A resize or reflow moves the table without a scroll; re-measure the pin after each layout.
  const tableLayouts = useSharedValue(0);
  // Pin the header row to the top of the visible conversation while the table passes under it.
  const headerStyle = useAnimatedStyle(() => {
    if (!sticky || !globalThis._WORKLET) return { transform: [{ translateY: 0 }] };
    sticky.scrollY.get();
    tableLayouts.get();
    const tableFrame = measure(tableRef);
    const feedFrame = measure(sticky.scrollRef);
    if (!tableFrame || !feedFrame) return { transform: [{ translateY: 0 }] };
    const translateY = chatTableHeaderOffset(
      feedFrame.pageY + sticky.topInset.get(),
      tableFrame.pageY,
      tableFrame.height,
      headerHeight.get(),
    );
    return { transform: [{ translateY }] };
  });

  return (
    <Reanimated.View
      ref={tableRef}
      onLayout={(event) => {
        setMeasuredWidth(event.nativeEvent.layout.width);
        tableLayouts.set(tableLayouts.get() + 1);
      }}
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
          {[labels.map((label) => label.text), ...table.visibleRows].map((row, index) => {
            const rowView = (
              <Reanimated.View
                onLayout={
                  index === 0
                    ? (event) => headerHeight.set(event.nativeEvent.layout.height)
                    : undefined
                }
                style={[{ flexDirection: "row" }, index === 0 && [styles.header, headerStyle]]}
              >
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
                          accessibilityLabel={gt("{column}: {value}", {
                            column: label.text,
                            value,
                          })}
                          accessibilityHint={gt("Opens the full cell")}
                          style={styles.value}
                          onPress={() => setDetail({ row: index - 1, column: position })}
                        >
                          {cell}
                        </Pressable>
                      ) : (
                        <View
                          style={[
                            styles.value,
                            header && { backgroundColor: label.backgroundColor },
                          ]}
                        >
                          {cell}
                        </View>
                      )}
                    </Animated.View>
                  );
                })}
              </Reanimated.View>
            );
            return (
              <ChatTableRowMenu
                // oxlint-disable-next-line react/no-array-index-key -- Streaming appends rows in source order.
                key={index}
                quote={
                  index > 0 && textProps.onReplyTableRow
                    ? chatTableRowQuote(table, index - 1)
                    : null
                }
                onReply={textProps.onReplyTableRow}
              >
                {rowView}
              </ChatTableRowMenu>
            );
          })}
        </View>
      </Animated.ScrollView>
      {measuredWidths?.key !== widthKey ? (
        <ColumnWidthMeasurement
          key={widthKey}
          spec={measureSpec}
          headerStyle={headerTextStyle}
          onComplete={(widths) => setMeasuredWidths({ key: widthKey, widths })}
        />
      ) : null}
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
    </Reanimated.View>
  );
}

/** Measures each column's widest single-line value and longest header word. */
function ColumnWidthMeasurement({
  spec,
  headerStyle,
  onComplete,
}: {
  readonly spec: ReadonlyArray<{
    readonly header: readonly string[];
    readonly values: readonly string[];
    readonly valueStyle: TextStyle;
  }>;
  readonly headerStyle: TextStyle;
  readonly onComplete: (widths: readonly number[]) => void;
}) {
  const widths = useRef(new Map<string, number>());
  const total = spec.reduce((sum, column) => sum + column.header.length + column.values.length, 0);
  const report = (id: string, width: number) => {
    widths.current.set(id, width);
    if (widths.current.size !== total) return;
    onComplete(
      spec.map((column, index) =>
        Math.max(
          0,
          ...[...column.header.keys()].map((at) => widths.current.get(`${index}:h${at}`) ?? 0),
          ...[...column.values.keys()].map((at) => widths.current.get(`${index}:v${at}`) ?? 0),
        ),
      ),
    );
  };
  if (total === 0) return null;
  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={styles.widthMeasurement}
    >
      {spec.flatMap((column, index) => [
        ...column.header.map((word, position) => (
          <Text
            // oxlint-disable-next-line react/no-array-index-key -- Repeated header words each report a width.
            key={`${index}:h${position}`}
            numberOfLines={1}
            style={[headerStyle, styles.intrinsic]}
            onLayout={(event) => report(`${index}:h${position}`, event.nativeEvent.layout.width)}
          >
            {word}
          </Text>
        )),
        ...column.values.map((value, position) => (
          <Text
            // oxlint-disable-next-line react/no-array-index-key -- Values are distinct within a column; the index is the report slot.
            key={`${index}:v${position}`}
            numberOfLines={1}
            style={[column.valueStyle, styles.intrinsic]}
            onLayout={(event) => report(`${index}:v${position}`, event.nativeEvent.layout.width)}
          >
            {value}
          </Text>
        )),
      ])}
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
  widthMeasurement: { position: "absolute", left: 0, top: 0, width: 4000, opacity: 0 },
  intrinsic: { alignSelf: "flex-start" },
  header: { zIndex: 2 },
  detail: { paddingHorizontal: 20, paddingVertical: 14, gap: 8 },
});
