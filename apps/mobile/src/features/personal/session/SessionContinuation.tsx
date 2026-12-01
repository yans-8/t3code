import { useQueuedThreadKeys } from "../../../state/use-thread-outbox";
import { scopedThreadKey } from "../../../lib/scopedEntities";
import {
  threadRuntimeIsActive,
  type EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { View } from "react-native";
import { Menu } from "../../../components/ui/Menu";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { useEnvironmentScope } from "../../../state/session";
import { useRemoteEnvironmentRuntime } from "../../../state/use-remote-environment-registry";
import { useContextWindowContinue } from "../../threads/personal/ContextRing";

export function SessionContinuation({ shell }: { shell: EnvironmentThreadShell }) {
  const gt = useGT();
  const queued = useQueuedThreadKeys().has(scopedThreadKey(shell.environmentId, shell.id));
  const runtime = useRemoteEnvironmentRuntime(shell.environmentId);
  const canOperate = useEnvironmentScope(shell.environmentId, AuthOrchestrationOperateScope);
  const continuation = useContextWindowContinue({
    environmentId: shell.environmentId,
    shell,
    inSession: true,
    canOperate,
    serverConfig: runtime?.serverConfig ?? null,
    atStoppingPoint:
      !queued &&
      !threadRuntimeIsActive(shell.runtime) &&
      !shell.hasPendingApprovals &&
      !shell.hasPendingUserInput &&
      shell.pendingBackgroundTasks.length === 0,
  });
  if (
    !continuation.supported ||
    !canOperate ||
    (!continuation.continuing && continuation.disabledReason)
  )
    return null;
  return (
    <Menu
      accessibilityLabel={gt("Session actions")}
      actions={[
        {
          id: "continue",
          title: gt("Continue Session in new thread"),
          image: "plus.bubble",
          attributes: { disabled: continuation.continuing || continuation.disabledReason !== null },
        },
      ]}
      onPressAction={() =>
        void continuation.onContinue(continuation.reviewDisabledReason ? "keep" : "review")
      }
    >
      <View className="size-11 items-center justify-center px-3">
        <SymbolView name="ellipsis" size={18} tintColorClassName="accent-foreground" />
      </View>
    </Menu>
  );
}
