import type { OrchestrationV2ProjectedTurnItem } from "@t3tools/contracts";

/** Replies in forks can include work done in a different source thread. */
export function evidenceForReply(
  history: readonly OrchestrationV2ProjectedTurnItem[],
  reply: OrchestrationV2ProjectedTurnItem,
) {
  if (reply.item.runId === null) return [];
  return history.filter(
    (row) =>
      row.sourceThreadId === reply.sourceThreadId &&
      row.item.runId === reply.item.runId &&
      row.position <= reply.position &&
      (row.item.type === "command_execution" ||
        row.item.type === "file_change" ||
        row.item.type === "file_search"),
  );
}

export interface RecordedFilePassage {
  readonly path: string;
  readonly line: number;
  readonly text: string;
}

function citedHunk(diff: string, line: number): string | null {
  const lines = diff.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const match = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(lines[i]!);
    if (!match) continue;
    const start = Number(match[1]);
    if (line < start || line >= start + Number(match[2] ?? 1)) continue;
    let end = i + 1;
    while (end < lines.length && !/^(?:@@ |diff --git )/.test(lines[end]!)) end++;
    return lines.slice(i, end).join("\n");
  }
  return null;
}

/** An exact full path in this turn can resolve to the captured row/hunk before consulting the current workspace. */
export function recordedFilePassage(
  history: readonly OrchestrationV2ProjectedTurnItem[],
  reply: Pick<OrchestrationV2ProjectedTurnItem, "sourceThreadId" | "sourceItemId">,
  path: string,
  line: number,
  workspaceRoot?: string | null,
): RecordedFilePassage | null {
  const message = history.find(
    (row) => row.sourceThreadId === reply.sourceThreadId && row.sourceItemId === reply.sourceItemId,
  );
  if (!message) return null;
  const relative = (value: string) => {
    const normalized = value.replaceAll("\\", "/");
    const root = workspaceRoot?.replaceAll("\\", "/").replace(/\/+$/, "");
    return root && normalized.startsWith(root + "/")
      ? normalized.slice(root.length + 1)
      : normalized.replace(/^\.\//, "");
  };
  for (const { item } of evidenceForReply(history, message).reverse()) {
    if (item.type === "file_search") {
      const hit = item.results?.find(
        (result) =>
          relative(result.fileName) === relative(path) && result.line === line && result.preview,
      );
      if (hit?.preview) return { path: hit.fileName, line, text: hit.preview };
    } else if (
      item.type === "file_change" &&
      item.diffStr &&
      relative(item.fileName) === relative(path)
    ) {
      // Multi-file patches cannot establish the file for a line from the outer filename.
      if ((item.diffStr.match(/^diff --git /gm)?.length ?? 0) > 1) continue;
      const text = citedHunk(item.diffStr, line);
      if (text) return { path: item.fileName, line, text };
    }
  }
  return null;
}
