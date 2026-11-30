import { useAtomValue } from "@effect/atom-react";
import { type StaticScreenProps, useNavigation } from "@react-navigation/native";
import { parseScopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, RunId, ThreadId, type ScopedThreadRef } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { useQuietThreadShell } from "../../state/entities";
import { environmentThreadDetails, environmentThreadShells } from "../../state/threads";
import { FocusedApprovalContent } from "../personal/FocusedApprovalContent";
import {
  discoverFocusedApprovals,
  type FocusedApprovalTarget,
} from "../personal/focused-approval-version";
import { useOpenThreadKey } from "../personal/needs-you-state";
import { LaneMarkdown } from "../personal/session/LaneMarkdown";
import { RequestControls } from "../personal/session/SessionRequests";

type Params = { environmentId: string; threadId: string; kind: string; id: string };

export function NotificationActivityScreen({ route }: StaticScreenProps<Params>) {
  const gt = useGT();
  const navigation = useNavigation();
  const originKey = useOpenThreadKey();
  const origin = useQuietThreadShell(originKey ? parseScopedThreadKey(originKey) : null);
  const { environmentId, threadId, kind, id } = route.params;
  const ref = scopeThreadRef(EnvironmentId.make(environmentId), ThreadId.make(threadId));
  return (
    <View className="flex-1 bg-sheet">
      <View className="border-b border-border px-4 py-2">
        <Button
          label={
            origin ? gt("Return to {thread}", { thread: origin.title }) : gt("Return to workspace")
          }
          onPress={() =>
            navigation.canGoBack() ? navigation.goBack() : navigation.navigate("Home")
          }
        />
      </View>
      <NotificationDetail
        key={JSON.stringify([environmentId, threadId, kind, id])}
        source={ref}
        kind={kind}
        id={id}
      />
    </View>
  );
}

function NotificationDetail({
  source,
  kind,
  id,
}: {
  source: ScopedThreadRef;
  kind: string;
  id: string;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const shell = useQuietThreadShell(source);
  const rows = useAtomValue(environmentThreadDetails.timelineVisibleTurnItemsAtom(source));
  const state = useAtomValue(environmentThreadDetails.stateAtom(source));
  const status = state.status;
  const projection = Option.getOrNull(state.data);

  const children = useAtomValue(environmentThreadShells.childThreadInputsAtom(source));
  const [selected, setSelected] = useState<FocusedApprovalTarget | null>(null);
  if (selected) return <FocusedApprovalContent target={selected} />;
  const legacy = kind.startsWith("legacy-");
  const at = Number(id);
  let runId = kind === "run" ? RunId.make(id) : null;
  let requestId = kind === "request" ? id : null;
  if (legacy && projection && status === "live" && !state.history.hasMoreHistory) {
    if (kind === "legacy-done") {
      const runs = projection.runs.filter(
        (run) =>
          run.status === "completed" && run.completedAt && run.completedAt.epochMilliseconds <= at,
      );
      if (runs.length === 1) runId = runs[0]!.id;
    } else {
      const requests = projection.runtimeRequests.filter(
        (item) =>
          item.kind !== "auth_refresh" &&
          (item.kind === "user_input") === (kind === "legacy-input") &&
          item.createdAt.epochMilliseconds <= at &&
          (!item.resolvedAt || item.resolvedAt.epochMilliseconds >= at),
      );
      if (requests.length === 1) requestId = requests[0]!.id;
    }
  }
  const request =
    requestId !== null &&
    [shell, ...children].find((thread) => thread?.source.pendingRuntimeRequest?.id === requestId);
  const approvals = runId ? discoverFocusedApprovals(rows, runId, null) : [];
  const reply =
    runId &&
    rows.findLast(
      ({ visibility, item }) =>
        visibility === "local" && item.runId === runId && item.type === "assistant_message",
    )?.item;
  return (
    <ScreenScrollView contentContainerStyle={{ padding: 16, gap: 12 }}>
      {shell && (
        <AppText textRole="headline" accessibilityRole="header">
          {shell.title}
        </AppText>
      )}
      {request && requestId !== null && status === "live" ? (
        <RequestControls shell={request} requestId={requestId} />
      ) : approvals.length > 0 && shell ? (
        approvals.map((approval) => (
          <Button
            key={approval.draft.taskId}
            label={
              gt("Review email to {recipient}", { recipient: approval.draft.to.join(", ") }) +
              " · " +
              approval.draft.subject
            }
            onPress={() => setSelected({ ...approval, ref: source, threadTitle: shell.title })}
          />
        ))
      ) : reply && reply.type === "assistant_message" ? (
        <LaneMarkdown markdown={reply.text} />
      ) : (
        <AppText textRole="body">
          {status === "live" || status === "deleted"
            ? legacy
              ? gt(
                  "This notification identifies the conversation only. Open it to inspect the source.",
                )
              : gt("The item in this notification is no longer available.")
            : gt("Waiting for the source environment…")}
        </AppText>
      )}
      <Button
        label={gt("Open source conversation")}
        onPress={() =>
          navigation.navigate("ThreadInspectorFullscreen", {
            environmentId: String(source.environmentId),
            threadId: String(source.threadId),
          })
        }
      />
    </ScreenScrollView>
  );
}
