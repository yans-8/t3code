import { Platform, Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { useMemo, useState } from "react";
import { useGT } from "gt-react-native";
import type { AssistantCitation } from "@t3tools/contracts";
import { nativeTaskMarkerOffset } from "../lib/markdownTaskMarker";
import { parseAssistantCitationHref } from "@t3tools/shared/assistantCitations";
import { AssistantCitationSheet } from "../components/AssistantCitationSheet";
import {
  chatTableRowQuote,
  markdownReferenceDefinitions,
  splitChatTables,
  withReferenceDefinitions,
  type ChatTableBlock,
} from "../lib/markdownDocument";
import { copyTextWithHaptic } from "../lib/copyTextWithHaptic";
import type { SelectableMarkdownTextProps } from "./SelectableMarkdownText.types";

import { useWorkspaceSettledContentWidth } from "../features/layout/workspace-content-width";
import { defaultChatTableGrid } from "./chatTableResponsive";
import { useAppearancePreferences } from "../features/settings/appearance/AppearancePreferencesProvider";
import { ChatTableRowMenu } from "./ChatTableRowMenu";
import { CompactChatGrid } from "./CompactChatGrid";
import { MobileEnrichedMarkdownText } from "./EnrichedMarkdownText";
import { themeColorWithAlpha } from "../lib/mobileTheme";
import { useUniwindTheme } from "../lib/useUniwindTheme";

export type {
  MarkdownFileContextMenu,
  MarkdownFileContextMenuAction,
  MarkdownImageRenderer,
  MarkdownImageRequest,
  MarkdownImageSourceResolver,
  MarkdownLinkCustomization,
  NativeMarkdownTextStyle,
  SelectableMarkdownSkill,
} from "./SelectableMarkdownText.types";

export function SelectableMarkdownText(props: SelectableMarkdownTextProps) {
  const [citation, setCitation] = useState<AssistantCitation | null>(null);
  const gt = useGT();
  const hasCitations = props.markdown.includes("t3-citation:");
  const theme = useUniwindTheme();
  const selectionColor = themeColorWithAlpha(theme["--color-focus"], 0.32);
  const selectionHandleColor = theme["--color-focus"];
  const textStyle =
    Platform.OS === "android"
      ? { selectionColor, selectionHandleColor, ...props.textStyle }
      : props.textStyle;
  return (
    <>
      <SelectableMarkdownBody
        {...props}
        textStyle={textStyle}
        onLinkPress={
          hasCitations
            ? (href) => {
                const quote = parseAssistantCitationHref(href);
                if (quote) setCitation(quote);
                else props.onLinkPress?.(href);
              }
            : props.onLinkPress
        }
        fileContextMenu={
          hasCitations
            ? (href) =>
                parseAssistantCitationHref(href)
                  ? {
                      title: gt`Assistant quote`,
                      actions: [
                        { id: "open-quote", title: gt`Open quote` },
                        { id: "copy-quote", title: gt`Copy quote` },
                      ],
                    }
                  : props.fileContextMenu?.(href)
            : props.fileContextMenu
        }
        onFileContextMenuAction={
          hasCitations
            ? (href, actionId) => {
                const quote = parseAssistantCitationHref(href);
                if (quote) {
                  if (actionId === "open-quote") setCitation(quote);
                  else if (actionId === "copy-quote") copyTextWithHaptic(quote.text);
                } else props.onFileContextMenuAction?.(href, actionId);
              }
            : props.onFileContextMenuAction
        }
      />
      {citation ? (
        <AssistantCitationSheet citation={citation} onClose={() => setCitation(null)} />
      ) : null}
    </>
  );
}

function SelectableMarkdownBody(props: SelectableMarkdownTextProps) {
  const split = useMemo(() => {
    if (!props.chatTables || Platform.OS !== "ios") return null;
    const blocks = splitChatTables(props.markdown, props.streaming);
    return blocks ? { blocks, definitions: markdownReferenceDefinitions(props.markdown) } : null;
  }, [props.chatTables, props.markdown, props.streaming]);

  const taskHandler = (markdown: string, offset: number, prefixLength: number) =>
    props.onTaskListMarkerPress
      ? (event: { index: number; text: string; checked: boolean }) => {
          props.onTaskListMarkerPress?.({
            markerOffset: nativeTaskMarkerOffset(markdown, event, offset, prefixLength),
            checked: event.checked,
          });
        }
      : props.onTaskListItemPress;
  if (!props.chatTables || Platform.OS !== "ios")
    return (
      <MobileEnrichedMarkdownText
        {...props}
        onTaskListItemPress={taskHandler(props.markdown, 0, 0)}
      />
    );
  const { marginTop, marginBottom, onTaskListMarkerPress: _markerPress, ...bodyProps } = props;
  const blocks = split?.blocks ?? [
    { kind: "markdown" as const, offset: 0, markdown: props.markdown },
  ];
  const definitions = split?.definitions ?? [];
  const bomLength = props.markdown.startsWith("\uFEFF") ? 1 : 0;
  return (
    <View style={{ flexShrink: 1, minWidth: 0, marginTop, marginBottom }}>
      {blocks.map((block) =>
        block.kind === "table" ? (
          <ChatTable
            key={`table:${block.offset}`}
            table={block}
            definitions={definitions}
            textProps={{ ...bodyProps, streaming: false }}
          />
        ) : (
          (() => {
            const markdown = withReferenceDefinitions(block.markdown, definitions);
            return (
              <MobileEnrichedMarkdownText
                key={`markdown:${block.offset}`}
                {...bodyProps}
                streaming={
                  props.streaming === true &&
                  (split === null ||
                    block.offset + block.markdown.length + bomLength === props.markdown.length)
                }
                markdown={markdown}
                onTaskListItemPress={taskHandler(
                  markdown,
                  block.offset + (split ? bomLength : 0),
                  markdown.length - block.markdown.length,
                )}
              />
            );
          })()
        ),
      )}
    </View>
  );
}

const CHAT_TABLE_LABEL_COLORS = {
  light: ["#245baf", "#17684c", "#a64148", "#7241a3", "#87560e"],
  dark: ["#93baff", "#78dcb0", "#ffa1a7", "#d4aaff", "#f6c577"],
} as const;

function chatTableLabelColors(appearance: keyof typeof CHAT_TABLE_LABEL_COLORS, column: number) {
  const preset = CHAT_TABLE_LABEL_COLORS[appearance][column];
  if (preset) return { color: preset, backgroundColor: themeColorWithAlpha(preset, 0.16) };

  const hue = (185 + (column - CHAT_TABLE_LABEL_COLORS.light.length) * 137.508) % 360;
  const saturation = appearance === "dark" ? "76%" : "73%";
  const lightness = appearance === "dark" ? "77%" : "23%";
  return {
    color: `hsl(${hue}, ${saturation}, ${lightness})`,
    backgroundColor: `hsla(${hue}, ${saturation}, ${lightness}, 0.16)`,
  };
}

/** The stacked view's label column; the row menu takes it over when a row can be quoted. */
const LABEL_COLUMN_STYLE = { width: "30%", maxWidth: 140 } as const;

function ChatTable({
  table,
  definitions,
  textProps,
}: {
  readonly table: Extract<ChatTableBlock, { kind: "table" }>;
  readonly definitions: readonly string[];
  readonly textProps: SelectableMarkdownTextProps;
}) {
  const { width: windowWidth } = useWindowDimensions();
  const paneWidth = useWorkspaceSettledContentWidth();
  const [measuredGrid, setMeasuredGrid] = useState<boolean | null>(null);
  const autoGrid = measuredGrid ?? defaultChatTableGrid((paneWidth ?? windowWidth) - 32);
  const [override, setOverride] = useState<{ autoGrid: boolean; grid: boolean } | null>(null);
  const grid = override?.autoGrid === autoGrid ? override.grid : autoGrid;
  const gt = useGT();
  const { textStyle } = textProps;
  const { themeAppearance } = useAppearancePreferences();
  const labels = table.headers.map((header, index) => ({
    text: header || gt`Column ${{ n: index + 1 }}`,
    ...chatTableLabelColors(themeAppearance, index),
  }));
  return (
    <View
      style={{ marginBottom: 8 }}
      onLayout={({ nativeEvent }) => {
        if (nativeEvent.layout.width <= 0) return;
        const next = defaultChatTableGrid(nativeEvent.layout.width);
        setMeasuredGrid(next);
        setOverride((current) => (current?.autoGrid === next ? current : null));
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: grid }}
        onPress={() => setOverride({ autoGrid, grid: !grid })}
        style={{
          minHeight: 44,
          alignSelf: "flex-end",
          justifyContent: "center",
          paddingHorizontal: 10,
        }}
      >
        <Text style={{ color: textStyle.linkColor, fontSize: textStyle.fontSize }}>
          {grid ? gt`View stacked rows` : gt`View grid`}
        </Text>
      </Pressable>
      {grid ? (
        <CompactChatGrid
          labels={labels}
          table={table}
          definitions={definitions}
          textProps={textProps}
        />
      ) : (
        table.rows.map((row, rowIndex) => {
          const quote = textProps.onReplyTableRow ? chatTableRowQuote(table, rowIndex) : null;
          return (
            <View
              // oxlint-disable-next-line react/no-array-index-key -- Streamed Markdown appends rows in source order.
              key={rowIndex}
              style={{
                borderTopWidth: StyleSheet.hairlineWidth,
                borderTopColor: textStyle.dividerColor,
                paddingVertical: 10,
                gap: 4,
              }}
            >
              {labels.map((label, column) => {
                const value = row[column];
                return (
                  <View
                    // oxlint-disable-next-line react/no-array-index-key -- Columns are positional, including duplicate headers.
                    key={column}
                    style={{ flexDirection: "row", alignItems: "flex-start", gap: 8 }}
                  >
                    {/* The values stay selectable, so the row's long-press lives on its labels. */}
                    <ChatTableRowMenu
                      quote={quote}
                      onReply={textProps.onReplyTableRow}
                      style={LABEL_COLUMN_STYLE}
                    >
                      <View
                        style={
                          quote === null
                            ? { ...LABEL_COLUMN_STYLE, alignItems: "flex-start" }
                            : { alignItems: "flex-start" }
                        }
                      >
                        <Text
                          style={{
                            color: label.color,
                            backgroundColor: label.backgroundColor,
                            borderRadius: 5,
                            overflow: "hidden",
                            paddingHorizontal: 7,
                            fontSize: textStyle.fontSize * 0.8,
                            lineHeight: textStyle.lineHeight,
                            fontWeight: "700",
                          }}
                        >
                          {label.text}
                        </Text>
                      </View>
                    </ChatTableRowMenu>
                    {value ? (
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <MobileEnrichedMarkdownText
                          {...textProps}
                          chatTableCell={column === 0 ? "primary" : "value"}
                          markdown={withReferenceDefinitions(value, definitions)}
                        />
                      </View>
                    ) : null}
                  </View>
                );
              })}
            </View>
          );
        })
      )}
    </View>
  );
}
