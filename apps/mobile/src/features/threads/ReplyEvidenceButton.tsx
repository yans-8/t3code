import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ThreadId, OrchestrationV2ProjectedTurnItem } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { AppText } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { Sheet } from "../../components/ui/Sheet";
import { useTurnItemDetail } from "../../state/queries";
import { environmentThreadDetails, threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { evidenceForReply } from "./replyEvidence";

type EvidenceProps = {
  environmentId: EnvironmentId;
  threadId: ThreadId;
  reply: OrchestrationV2ProjectedTurnItem;
};

// Subscribe to history and request omitted output only while the user inspects the evidence.
export function ReplyEvidenceButton(props: EvidenceProps) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt("Inspect this reply’s evidence")}
        className="min-h-[44px] justify-center px-1"
        onPress={() => setOpen(true)}
      >
        <AppText className="font-t3-medium text-xs text-foreground-secondary">
          {gt("Evidence")}
        </AppText>
      </Pressable>
      {open ? (
        <Sheet title={gt("Reply evidence")} onClose={() => setOpen(false)}>
          <EvidenceBody {...props} />
        </Sheet>
      ) : null}
    </>
  );
}

function EvidenceBody({ environmentId, threadId, reply }: EvidenceProps) {
  const gt = useGT();
  const history = useAtomValue(
    environmentThreadDetails.timelineVisibleTurnItemsAtom(scopeThreadRef(environmentId, threadId)),
  );
  const rows = evidenceForReply(history, reply);
  const anchors = history.filter(
    (row) =>
      row.item.deferredWork &&
      row.item.runId === reply.item.runId &&
      row.sourceThreadId === reply.sourceThreadId &&
      row.position <= reply.position,
  );
  const load = useAtomCommand(threadEnvironment.loadEarlierHistory, { reportFailure: false });
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [selected, setSelected] = useState<OrchestrationV2ProjectedTurnItem | null>(null);
  const readEarlier = async () => {
    if (loading) return;
    setLoading(true);
    try {
      const result = await Promise.all(
        anchors.map((row) =>
          load({ environmentId, input: { threadId, workAnchorId: row.sourceItemId } }),
        ),
      );
      setFailed(result.some((item) => item._tag === "Failure" || item.value._tag === "error"));
    } catch {
      setFailed(true);
    }
    setLoading(false);
  };
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      contentContainerClassName="gap-3 px-4 py-4"
    >
      {selected ? (
        <>
          <Button
            tone="text"
            label={gt("Back to this reply’s evidence")}
            onPress={() => setSelected(null)}
          />
          <EvidenceDetail environmentId={environmentId} row={selected} />
        </>
      ) : (
        <>
          {rows.map((row) => {
            const item = row.item;
            const title =
              item.type === "command_execution"
                ? item.input
                : item.type === "file_change"
                  ? item.fileName
                  : item.type === "file_search"
                    ? item.pattern
                    : null;
            return (
              <Pressable
                key={row.sourceItemId}
                accessibilityRole="button"
                className="min-h-[44px] gap-1 border-b border-border-subtle py-2"
                onPress={() => setSelected(row)}
              >
                <AppText className="text-xs text-foreground-muted">
                  {item.type === "command_execution"
                    ? gt("Command output")
                    : item.type === "file_change"
                      ? gt("Recorded change")
                      : gt("Recorded file matches")}
                </AppText>
                <AppText className="font-t3-medium text-sm text-foreground" numberOfLines={3}>
                  {title || item.title || gt("View details")}
                </AppText>
              </Pressable>
            );
          })}
          {anchors.length ? (
            <Button
              tone="secondary"
              disabled={loading}
              label={failed ? gt("Retry loading earlier evidence") : gt("Load earlier evidence")}
              onPress={() => void readEarlier()}
            />
          ) : null}
          {!rows.length && !anchors.length ? (
            <AppText>{gt("No recorded commands or file evidence for this reply.")}</AppText>
          ) : null}
        </>
      )}
    </ScrollView>
  );
}

function EvidenceDetail({
  row,
  environmentId,
}: {
  row: OrchestrationV2ProjectedTurnItem;
  environmentId: EnvironmentId;
}) {
  const gt = useGT();
  const withheld = row.item.type === "command_execution" && row.item.outputOmitted;
  const detail = useTurnItemDetail(withheld ? { environmentId, row } : null);
  const item = detail.data?.item ?? row.item;
  const [all, setAll] = useState(false);
  let title: string;
  let body: string;
  if (item.type === "command_execution") {
    title = item.input;
    body =
      item.output ??
      (withheld
        ? (detail.error ??
          (detail.data ? gt("Original output unavailable.") : gt("Loading output…")))
        : gt("No recorded output."));
  } else if (item.type === "file_change") {
    title = item.fileName;
    body =
      item.diffStr ||
      [item.oldStr && gt("Before"), item.oldStr, item.newStr && gt("After"), item.newStr]
        .filter(Boolean)
        .join("\n") ||
      (item.changes ?? []).map((change) => `${change.operation} · ${change.path}`).join("\n") ||
      gt("No patch was captured for this file.");
  } else if (item.type === "file_search") {
    title = item.pattern ?? gt("Recorded file matches");
    body =
      (item.results ?? [])
        .map(
          (match) =>
            `${match.fileName}${match.line ? ":" + match.line : ""}\n${match.preview ?? ""}`,
        )
        .join("\n\n") || gt("No recorded matches.");
  } else return null;

  const excerpt = body.length > 8192 && !all;
  return (
    <View className="gap-3">
      <AppText selectable className="font-t3-medium text-base text-foreground">
        {title}
      </AppText>
      {item.type === "command_execution" && item.exitCode !== undefined ? (
        <AppText className="text-xs text-foreground-muted">
          {gt("Exit code {code}", { code: item.exitCode })}
        </AppText>
      ) : null}
      <AppText selectable className="font-mono text-sm text-foreground">
        {excerpt ? body.slice(0, 8192) : body}
      </AppText>
      {excerpt ? (
        <Button tone="text" label={gt("Show full recorded text")} onPress={() => setAll(true)} />
      ) : null}
    </View>
  );
}
