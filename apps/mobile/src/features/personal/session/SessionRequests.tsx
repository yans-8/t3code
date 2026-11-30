import { useAtomValue } from "@effect/atom-react";
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { useWindowDimensions, View } from "react-native";
import { useDerivedValue, useSharedValue } from "react-native-reanimated";

import { AppText } from "../../../components/ui/AppText";
import { useProject } from "../../../state/entities";
import { useEnvironmentScope } from "../../../state/session";
import { environmentThreadDetails, environmentThreadShells } from "../../../state/threads";
import { useScopedThreadRequests } from "../../../state/use-selected-thread-requests";
import { PendingApprovalCard } from "../../threads/PendingApprovalCard";
import { PendingUserInputCard } from "../../threads/PendingUserInputCard";
import { ProposedPlanCard } from "../../threads/ProposedPlanCard";
import { LaneMarkdown } from "./LaneMarkdown";

export function RequestControls({
  shell,
  requestId,
}: {
  readonly shell: EnvironmentThreadShell;
  readonly requestId?: string;
}) {
  const ref = scopeThreadRef(shell.environmentId, shell.id);
  const pending = useAtomValue(environmentThreadDetails.pendingRequestsAtom(ref));
  const requests = useScopedThreadRequests(
    shell,
    pending && requestId
      ? {
          approvals: pending.approvals.filter((item) => item.requestId === requestId),
          userInputs: pending.userInputs.filter((item) => item.requestId === requestId),
        }
      : pending,
  );
  const project = useProject(scopeProjectRef(shell.environmentId, shell.projectId));
  const workspaceRoot = shell.worktreePath ?? project?.workspaceRoot ?? null;
  const status = useAtomValue(environmentThreadDetails.statusAtom(ref));
  const hasPermission = useEnvironmentScope(shell.environmentId, AuthOrchestrationOperateScope);
  const canOperate = hasPermission && (!requestId || status === "live");
  const [collapsed, setCollapsed] = useState(false);
  const progress = useSharedValue(1);
  const coverage = useSharedValue(0);
  const { height } = useWindowDimensions();
  const maxHeight = useDerivedValue(() => height * 0.65);
  const input = requests.activePendingUserInput;
  const rows = useAtomValue(environmentThreadDetails.timelineVisibleTurnItemsAtom(ref));
  const plan =
    !requestId && shell.hasActionableProposedPlan
      ? rows.findLast((row) => row.item.type === "proposed_plan")?.item
      : null;
  return (
    <>
      {requests.activePendingApprovals.map((approval) => (
        <PendingApprovalCard
          key={approval.requestId}
          approval={approval}
          canOperateThread={canOperate}
          respondingApprovalId={requests.respondingApprovalId}
          onRespond={requests.onRespondToApproval}
        />
      ))}
      {input ? (
        <PendingUserInputCard
          inline
          key={input.requestId}
          environmentId={shell.environmentId}
          threadId={shell.id}
          workspaceRoot={workspaceRoot}
          canOperateThread={canOperate}
          pendingUserInput={input}
          collapsed={collapsed}
          onToggleCollapsed={() => setCollapsed(!collapsed)}
          cardProgress={progress}
          cardCoverage={coverage}
          maxHeight={maxHeight}
          drafts={requests.activePendingUserInputDrafts}
          answers={requests.activePendingUserInputAnswers}
          respondingUserInputId={requests.respondingUserInputId}
          onSelectOption={requests.onSelectUserInputOption}
          onChangeCustomAnswer={requests.onChangeUserInputCustomAnswer}
          onSubmit={requests.onSubmitUserInput}
          onDismiss={requests.onDismissUserInput}
        />
      ) : null}
      {plan?.type === "proposed_plan" ? (
        <ProposedPlanCard
          environmentId={shell.environmentId}
          workspaceRoot={workspaceRoot}
          markdown={plan.markdown}
          renderMarkdown={(markdown) => <LaneMarkdown markdown={markdown} />}
        />
      ) : null}
    </>
  );
}

export function SessionRequests({ shell }: { readonly shell: EnvironmentThreadShell }) {
  const gt = useGT();
  const children = useAtomValue(
    environmentThreadShells.childThreadInputsAtom(scopeThreadRef(shell.environmentId, shell.id)),
  );
  return (
    <View className="gap-3">
      <RequestControls shell={shell} />
      {children
        .filter(
          (child) =>
            child.hasPendingApprovals ||
            child.hasPendingUserInput ||
            child.hasActionableProposedPlan,
        )
        .map((child) => (
          <View key={JSON.stringify([child.environmentId, child.id])} className="gap-2">
            <AppText textRole="headline">
              {gt("Request from {thread}", { thread: child.title })}
            </AppText>
            <RequestControls shell={child} />
          </View>
        ))}
    </View>
  );
}
