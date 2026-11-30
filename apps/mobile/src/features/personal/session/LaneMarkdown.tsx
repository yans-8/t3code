import { ScrollView, View } from "react-native";

import { useNavigation } from "@react-navigation/native";
import { readWorkflowEvidenceHref } from "../../../lib/workflowEvidenceLink";
import { useOpenPullRequest } from "../../../native/useOpenPullRequest";
import { useThreadShell } from "../../../state/entities";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { SelectableMarkdownText } from "../../../native/SelectableMarkdownText";
import { useMarkdownPreviewStyles } from "../../files/FileMarkdownPreview";

const FENCE_RE = /^ {0,3}(`{3,}|~{3,})/;
const TABLE_SEPARATOR_RE = /^ {0,3}\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;

type MarkdownChunk =
  | { readonly kind: "prose"; readonly text: string; readonly line: number }
  | {
      readonly kind: "table";
      readonly text: string;
      readonly line: number;
      readonly columns: number;
    };

function countTableColumns(headerLine: string): number {
  const trimmed = headerLine.trim().replace(/^\|/, "").replace(/\|$/, "");
  return trimmed.split("|").length;
}

function splitMarkdownTables(markdown: string): ReadonlyArray<MarkdownChunk> {
  const lines = markdown.split("\n");
  const chunks: MarkdownChunk[] = [];
  let proseLines: string[] = [];
  let proseStart = 0;
  let openFence: string | null = null;

  const flushProse = (nextLine: number) => {
    if (proseLines.join("").trim().length > 0) {
      chunks.push({ kind: "prose", text: proseLines.join("\n"), line: proseStart });
    }
    proseLines = [];
    proseStart = nextLine;
  };

  let index = 0;
  while (index < lines.length) {
    const line = lines[index]!;
    const fence = FENCE_RE.exec(line);
    if (openFence !== null) {
      proseLines.push(line);
      if (fence && fence[1]!.startsWith(openFence)) openFence = null;
      index += 1;
      continue;
    }
    if (fence) {
      openFence = fence[1]!;
      proseLines.push(line);
      index += 1;
      continue;
    }
    const next = lines[index + 1];
    if (
      next !== undefined &&
      line.includes("|") &&
      next.includes("|") &&
      TABLE_SEPARATOR_RE.test(next)
    ) {
      flushProse(index);
      const tableStart = index;
      const tableLines = [line, next];
      index += 2;
      while (index < lines.length && lines[index]!.includes("|") && lines[index]!.trim() !== "") {
        tableLines.push(lines[index]!);
        index += 1;
      }
      chunks.push({
        kind: "table",
        text: tableLines.join("\n"),
        line: tableStart,
        columns: countTableColumns(line),
      });
      proseStart = index;
      continue;
    }
    proseLines.push(line);
    index += 1;
  }
  flushProse(lines.length);
  return chunks;
}

/**
 * A message's markdown in a lane, with web links opening outside the app and wide GFM tables
 * given compact typography + horizontal scroll so 4–6 column Atlas plates stay legible on phones.
 */
export function LaneMarkdown(props: {
  readonly markdown: string;
  readonly threadRef?: ScopedThreadRef;
  readonly onReplyText?: (text: string) => void;
}) {
  const navigation = useNavigation();
  const thread = useThreadShell(props.threadRef ?? null);
  const openLinkTarget = useOpenPullRequest(
    thread && props.threadRef
      ? { context: { environmentId: props.threadRef.environmentId, projectId: thread.projectId } }
      : undefined,
  );
  const styles = useMarkdownPreviewStyles();
  const chunks = splitMarkdownTables(props.markdown);
  const compactTableFontSize = Math.min(styles.nativeTextStyle.fontSize, 12.5);
  const tableTextStyle = {
    ...styles.nativeTextStyle,
    fontSize: compactTableFontSize,
    lineHeight: Math.round(compactTableFontSize * 1.38),
  };
  const openLink = (href: string) => {
    const workflow = readWorkflowEvidenceHref(href);
    if (workflow?.step)
      navigation.navigate("WorkflowStep", {
        environmentId: workflow.environmentId,
        runId: workflow.runId,
        step: workflow.step,
      });
    else if (workflow)
      navigation.navigate("WorkflowRun", {
        environmentId: workflow.environmentId,
        runId: workflow.runId,
      });
    else if (/^https?:\/\//i.test(href)) void openLinkTarget(href);
  };

  if (chunks.length <= 1 && chunks[0]?.kind !== "table") {
    return (
      <SelectableMarkdownText
        markdown={props.markdown}
        textStyle={styles.nativeTextStyle}
        onLinkPress={openLink}
        onReplyText={props.onReplyText}
      />
    );
  }

  return (
    <View className="gap-1">
      {chunks.map((chunk) => {
        if (chunk.kind === "prose") {
          return (
            <SelectableMarkdownText
              key={`prose:${chunk.line}`}
              markdown={chunk.text}
              textStyle={styles.nativeTextStyle}
              onLinkPress={openLink}
              onReplyText={props.onReplyText}
            />
          );
        }
        const tableNode = (
          <SelectableMarkdownText
            markdown={chunk.text}
            textStyle={tableTextStyle}
            onLinkPress={openLink}
            onReplyText={props.onReplyText}
          />
        );
        if (chunk.columns < 4) {
          return <View key={`table:${chunk.line}`}>{tableNode}</View>;
        }
        return (
          <ScrollView
            key={`table:${chunk.line}`}
            horizontal
            showsHorizontalScrollIndicator
            nestedScrollEnabled
          >
            <View style={{ minWidth: Math.max(360, chunk.columns * 96) }}>{tableNode}</View>
          </ScrollView>
        );
      })}
    </View>
  );
}
