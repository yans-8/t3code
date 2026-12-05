import { useQueuedThreadKeys } from "../../../state/use-thread-outbox";
import { scopedThreadKey } from "../../../lib/scopedEntities";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { freshAtlasSessionReadiness } from "@t3tools/client-runtime/personal/session-mode";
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
import { useSelectWorkspaceTab } from "../../layout/workspace/useSelectWorkspaceTab";
import { startFreshAtlasSession, useFreshAtlasSessionStarting } from "./freshAtlasSession";
import { useOpenLaneThread } from "./SessionThreadPane";
import { setSessionCoordinator } from "./sessionState";

interface NavigationActions {
  readonly onOpenThread?: (() => void) | undefined;
  readonly onExit?: () => void;
}

export function SessionContinuation({
  shell,
  ...navigation
}: { shell: EnvironmentThreadShell } & NavigationActions) {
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
  const showContinue =
    continuation.supported &&
    canOperate &&
    (continuation.continuing || !continuation.disabledReason);
  const coordinatorRef = scopeThreadRef(shell.environmentId, shell.id);
  const freshStarting = useFreshAtlasSessionStarting(coordinatorRef);
  const freshReadiness = freshAtlasSessionReadiness(shell);
  const openThread = useOpenLaneThread();
  const selectTab = useSelectWorkspaceTab();
  return (
    <SessionActionsMenu
      {...navigation}
      onContinue={
        showContinue
          ? () =>
              void continuation.onContinue(continuation.reviewDisabledReason ? "keep" : "review")
          : undefined
      }
      continueDisabled={continuation.continuing || continuation.disabledReason !== null}
      onFreshSession={
        canOperate && freshReadiness !== "unavailable"
          ? () =>
              void startFreshAtlasSession(coordinatorRef, {
                openThread,
                openSession: (target) => {
                  setSessionCoordinator(target);
                  selectTab("session");
                },
              })
          : undefined
      }
      freshSessionDisabled={freshStarting || queued || freshReadiness !== "ready"}
      freshSessionStarting={freshStarting}
    />
  );
}

export function SessionActionsMenu(
  props: NavigationActions & {
    readonly onContinue?: (() => void) | undefined;
    readonly continueDisabled?: boolean;
    readonly onFreshSession?: (() => void) | undefined;
    readonly freshSessionDisabled?: boolean;
    readonly freshSessionStarting?: boolean;
  },
) {
  const gt = useGT();
  const items = [
    { id: "open", title: gt("Open thread"), image: "arrow.up.right", perform: props.onOpenThread },
    {
      id: "continue",
      title: gt("Continue Session in new thread"),
      image: "plus.bubble",
      perform: props.onContinue,
    },
    {
      id: "fresh",
      title: props.freshSessionStarting
        ? gt("Preparing a fresh Atlas session…")
        : gt("Start fresh Atlas session"),
      image: "arrow.counterclockwise",
      perform: props.onFreshSession,
    },
    { id: "exit", title: gt("Exit session mode"), image: "xmark", perform: props.onExit },
  ].filter((item) => item.perform);
  if (items.length === 0) return null;
  return (
    <Menu
      accessibilityLabel={gt("Session actions")}
      actions={items.map(({ id, title, image }) => ({
        id,
        title,
        image,
        attributes: {
          disabled:
            (id === "continue" && props.continueDisabled === true) ||
            (id === "fresh" && props.freshSessionDisabled === true),
        },
      }))}
      onPressAction={({ nativeEvent }) =>
        items.find((item) => item.id === nativeEvent.event)?.perform?.()
      }
    >
      <View className="size-11 items-center justify-center px-3">
        <SymbolView name="ellipsis" size={18} tintColorClassName="accent-foreground" />
      </View>
    </Menu>
  );
}
