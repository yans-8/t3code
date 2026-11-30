import { Platform, Pressable, Text, View } from "react-native";
import { useMemo, useState } from "react";
import { useGT } from "gt-react-native";
import type { AssistantCitation } from "@t3tools/contracts";
import { parseAssistantCitationHref } from "@t3tools/shared/assistantCitations";
import { AssistantCitationSheet } from "../components/AssistantCitationSheet";
import {
  markdownReferenceDefinitions,
  splitChatTables,
  withReferenceDefinitions,
  type ChatTableBlock,
} from "../lib/markdownDocument";
import { copyTextWithHaptic } from "../lib/copyTextWithHaptic";
import type { SelectableMarkdownTextProps } from "./SelectableMarkdownText.types";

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
                      title: gt("Assistant quote"),
                      actions: [
                        { id: "open-quote", title: gt("Open quote") },
                        { id: "copy-quote", title: gt("Copy quote") },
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
    if (!props.chatTables || Platform.OS !== "ios" || Platform.isPad) return null;
    const blocks = splitChatTables(props.markdown);
    return blocks ? { blocks, definitions: markdownReferenceDefinitions(props.markdown) } : null;
  }, [props.chatTables, props.markdown]);

  if (!split) return <MobileEnrichedMarkdownText {...props} />;
  const { marginTop, marginBottom, ...bodyProps } = props;
  return (
    <View style={{ flexShrink: 1, minWidth: 0, marginTop, marginBottom }}>
      {split.blocks.map((block) =>
        block.kind === "table" ? (
          <ChatTable
            key={block.offset}
            table={block}
            definitions={split.definitions}
            textProps={bodyProps}
          />
        ) : (
          <MobileEnrichedMarkdownText
            key={block.offset}
            {...bodyProps}
            markdown={withReferenceDefinitions(block.markdown, split.definitions)}
          />
        ),
      )}
    </View>
  );
}

function ChatTable({
  table,
  definitions,
  textProps,
}: {
  readonly table: Extract<ChatTableBlock, { kind: "table" }>;
  readonly definitions: readonly string[];
  readonly textProps: SelectableMarkdownTextProps;
}) {
  const [grid, setGrid] = useState(false);
  const gt = useGT();
  const { textStyle } = textProps;
  const stacked = useMemo(() => {
    if (grid) return "";
    const rows = table.rows.map((row, index) => {
      const title = row[0] || table.headers[0] || gt("Row {n}", { n: index + 1 });
      const fields = table.headers.slice(1).map((header, fieldIndex) => {
        const label = header || gt("Column {n}", { n: fieldIndex + 2 });
        const value = row[fieldIndex + 1];
        return value ? `**${label}**<br>${value}` : `**${label}**`;
      });
      return [`#### ${title}`, ...fields].join("\n\n");
    });
    return withReferenceDefinitions(rows.join("\n\n---\n\n"), definitions);
  }, [table, definitions, grid, gt]);
  return (
    <View style={{ marginBottom: 8 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: grid }}
        onPress={() => setGrid((current) => !current)}
        style={{
          minHeight: 44,
          alignSelf: "flex-end",
          justifyContent: "center",
          paddingHorizontal: 10,
        }}
      >
        <Text style={{ color: textStyle.linkColor, fontSize: textStyle.fontSize }}>
          {grid ? gt("View stacked rows") : gt("View grid")}
        </Text>
      </Pressable>
      <MobileEnrichedMarkdownText
        {...textProps}
        markdown={grid ? withReferenceDefinitions(table.markdown, definitions) : stacked}
      />
    </View>
  );
}
