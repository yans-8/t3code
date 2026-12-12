import { useNavigation } from "@react-navigation/native";
import { resolveNextNeedsYou } from "@t3tools/client-runtime/personal/needs-you";
import { useOpenThreadInspector } from "./thread-inspector-navigation";
import { useAskT3 } from "./useAskT3";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { parseScopedThreadKey } from "@t3tools/client-runtime/environment";
import {
  EMPTY_ENVIRONMENT_THREAD_STATE,
  type EnvironmentThreadState,
} from "@t3tools/client-runtime/state/threads";
import { useAtomValue } from "@effect/atom-react";
import { Atom } from "effect/reactivity";
import { resolveThreadTitleText } from "@t3tools/shared/threadTitleIcon";
import * as Option from "effect/Option";
import { useGT, useMessages } from "gt-react-native";
import { Pressable, View } from "react-native";
import {
  AuthOrchestrationOperateScope,
  EnvironmentId,
  type ExecutionEnvironmentCapabilities,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";

import * as Dialog from "../../components/ui/Dialog";
import { serverEnvironment } from "../../state/server";
import { shellEnvironment } from "../../state/shell";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
import type { AppBarAction, AppBarMenu } from "../../components/ui/AppBar.types";
import { createNativeHeaderMenuWithPrimary } from "../../components/ui/nativeHeaderMenu.ios";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Toolbar } from "../../components/ui/Toolbar";
import { environmentThreadDetails } from "../../state/threads";
import { useWorkspaceState } from "../../state/workspace";
import {
  goToNextNeedsYou,
  useNeedsYouQueue,
  useShowNextNeedsYouButton,
} from "../personal/needs-you-state";
import { hidesEntryPoint, PERSONAL_SHELL } from "../personal/personal-shell";
import {
  useAdaptiveWorkspaceLayout,
  useWorkspacePaneState,
} from "../layout/AdaptiveWorkspaceLayout";
import type { ThreadInspectorMode } from "./thread-inspector-navigation";
import { useWorkspaceBackNavigation } from "../layout/workspace/useAndroidWorkspaceNavigation";
import {
  threadTerminalMenu,
  useThreadGitMenuDefinition,
  type ThreadGitControlsProps,
} from "./ThreadGitControls";

const NO_THREAD_STATE_ATOM = Atom.make(EMPTY_ENVIRONMENT_THREAD_STATE);
// Selected, so streamed text replacing the thread state does not re-render the header.
const selectSyncStatusShown = (state: EnvironmentThreadState) =>
  state.status === "synchronizing" || Option.isSome(state.error);

export function ThreadHeader(props: {
  readonly thread?: EnvironmentThreadShell;
  readonly canOperateThread?: boolean;
  readonly onFind?: (() => void) | undefined;
  readonly capabilities?: ExecutionEnvironmentCapabilities | undefined;
  readonly title: string;
  readonly subtitle: string;
  readonly subtitleAccent?: boolean;
  readonly gitControls: ThreadGitControlsProps;
  readonly onReturnToThread?: () => void;
  readonly draft?: boolean;
  readonly hasThreadCwd: boolean;
  readonly cwd: string | null;
  readonly inspectorMode: ThreadInspectorMode | null;
  readonly onOpenFilesInspector: () => void;
  /** The thread's scoped key, for Next; a draft has none. */
  readonly threadKey?: string;
  /** The title model is writing a new title; the header says so until it lands. */
  readonly titleRegenerating?: boolean;
  readonly hasSubagents?: boolean;
  readonly onOpenAgentsInspector?: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const goBack = useWorkspaceBackNavigation();
  const askT3 = useAskT3();
  const { startNewTask, toggleAuxiliaryPane } = useAdaptiveWorkspaceLayout();
  const { panes } = useWorkspacePaneState();
  const gitMenu = useThreadGitMenuDefinition(props.gitControls);
  const terminalMenu = threadTerminalMenu(props.gitControls, m);
  const queue = useNeedsYouQueue();
  const nextCount = queue.filter((entry) => entry.key !== props.threadKey).length;
  const next = resolveNextNeedsYou(queue, props.threadKey ?? null);
  const navigation = useNavigation();
  const openInspector = useOpenThreadInspector();
  const showNextButton = useShowNextNeedsYouButton();
  const { environments, state: workspaceState } = useWorkspaceState();
  const threadRef = props.threadKey ? parseScopedThreadKey(props.threadKey) : null;
  const routeEnvironment = threadRef
    ? environments.find((env) => env.environmentId === threadRef.environmentId)
    : undefined;
  const syncStatusShown = useAtomValue(
    threadRef === null ? NO_THREAD_STATE_ATOM : environmentThreadDetails.stateAtom(threadRef),
    selectSyncStatusShown,
  );
  // Don't clobber active connection or sync error subtitles with "Regenerating title…".
  const hasActiveConnectionOrSyncStatus =
    workspaceState.networkStatus === "offline" ||
    (routeEnvironment !== undefined &&
      (routeEnvironment.connectionState !== "connected" ||
        routeEnvironment.connectionError !== null)) ||
    syncStatusShown;
  const environmentId = EnvironmentId.make(String(props.gitControls.environmentId));
  const serverConfig = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const openInEditor = useAtomCommand(shellEnvironment.openInEditor, { reportFailure: false });
  const filesVisible = props.inspectorMode === "files" && panes.auxiliaryPaneVisible;
  const agentsVisible = props.inspectorMode === "agents" && panes.auxiliaryPaneVisible;
  const actions: AppBarAction[] = [];
  // The personal shell hides upstream's Agents header button.
  if (!PERSONAL_SHELL && props.hasSubagents && props.onOpenAgentsInspector) {
    actions.push({
      accessibilityLabel: gt`Agents`,
      icon: "person.2",
      selected: agentsVisible,
      separateBackground: false,
      onPress: agentsVisible ? toggleAuxiliaryPane : props.onOpenAgentsInspector,
    });
  }
  if (props.hasThreadCwd && !hidesEntryPoint("files")) {
    actions.push({
      accessibilityLabel: filesVisible ? gt`Close files` : gt`Open files`,
      icon: "folder",
      selected: filesVisible,
      disabled: !props.gitControls.canOpenFiles,
      separateBackground: false,
      onPress: filesVisible ? toggleAuxiliaryPane : props.onOpenFilesInspector,
    });
  }
  if (props.cwd && serverConfig?.availableEditors.includes("devin")) {
    actions.push({
      accessibilityLabel: gt`Open in ${{ editor: "Devin" }}`,
      icon: "desktopcomputer",
      subtitle: serverConfig.environment.label,
      overflowOnly: true,
      disabled: !canOperate,
      onPress: async () => {
        if (!props.cwd || !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope))
          return;
        const result = await openInEditor({
          environmentId,
          input: { cwd: props.cwd, editor: "devin" },
        });
        if (AsyncResult.isFailure(result)) {
          Dialog.alert(gt`Open in ${{ editor: "Devin" }}`, String(Cause.squash(result.cause)));
        }
      },
    });
  }
  if (PERSONAL_SHELL && props.onFind) {
    actions.push({
      accessibilityLabel: gt`Find in thread`,
      icon: "magnifyingglass",
      onPress: props.onFind,
    });
  }
  const menus = [
    hidesEntryPoint("git") ? null : gitMenu,
    hidesEntryPoint("terminal") ? null : terminalMenu,
  ].filter((menu): menu is AppBarMenu => menu !== null);
  const nextBadge = nextCount > 9 ? "9+" : String(nextCount);
  // Compact count + chevron pill so it leaves room for the thread title on narrow phones.
  const nextButton =
    PERSONAL_SHELL && showNextButton && nextCount > 0 && props.threadKey !== undefined ? (
      <Toolbar.Custom key="next-needs-you">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Next thread that needs you (${{ count: nextCount }})`}
          hitSlop={6}
          accessibilityHint={gt`Hold to review without leaving this conversation.`}
          onLongPress={() => {
            if (!next || !props.thread) return;
            const target = { environmentId: next.ref.environmentId, threadId: next.ref.threadId };
            if (
              !openInspector(
                { environmentId: props.thread.environmentId, threadId: props.thread.id },
                { type: "thread", ...target },
              )
            )
              navigation.navigate("ThreadInspectorFullscreen", {
                ...target,
                returnTitle: props.title,
              });
          }}
          onPress={goToNextNeedsYou}
          className="flex-row items-center gap-0.5 rounded-full bg-subtle-strong px-2.5 py-1.5 active:opacity-60"
        >
          <Text className="font-t3-semibold text-xs text-warning-foreground">{nextBadge}</Text>
          <SymbolView
            name="chevron.right"
            size={12}
            tintColorClassName="accent-warning-foreground"
          />
        </Pressable>
      </Toolbar.Custom>
    ) : null;

  const thread = props.thread;
  const title =
    PERSONAL_SHELL && thread ? resolveThreadTitleText(props.title, thread.source) : props.title;
  return (
    <>
      <AppBar
        title={title}
        titleContent={
          props.titleRegenerating ? (
            <View className="min-w-0 flex-row items-center gap-2">
              <Text
                numberOfLines={1}
                className="min-w-0 shrink font-t3-medium text-lg text-foreground"
              >
                {title}
              </Text>
              <AppActivityIndicator size="small" accessibilityLabel={gt`Regenerating title`} />
            </View>
          ) : undefined
        }
        // The iOS title is the system's own text, so the spinner there is the subtitle's words.
        subtitle={
          props.titleRegenerating && !hasActiveConnectionOrSyncStatus
            ? gt`Regenerating title…`
            : props.subtitle
        }
        subtitleAccent={
          props.titleRegenerating && !hasActiveConnectionOrSyncStatus
            ? undefined
            : props.subtitleAccent
        }
        onBackToList={goBack}
        backInSplitView={
          props.onReturnToThread
            ? {
                accessibilityLabel: gt`Return to chat`,
                icon: "chevron.left",
                onPress: props.onReturnToThread,
              }
            : undefined
        }
        actions={actions}
        menus={menus}
        trailing={[
          nextButton,
          PERSONAL_SHELL && !props.draft
            ? createNativeHeaderMenuWithPrimary(
                {
                  title: gt`New thread`,
                  icon: "square.and.pencil",
                  items: [
                    {
                      id: "start-by-voice",
                      title: gt`Ask T3 by voice`,
                      icon: "mic",
                      onPress: askT3,
                    },
                  ],
                },
                { identifier: "thread-compose", onPress: startNewTask },
              )
            : null,
        ]}
        hideBottomBorder
      />
    </>
  );
}
