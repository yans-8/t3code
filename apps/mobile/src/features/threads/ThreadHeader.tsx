import { useGT, useMessages } from "gt-react-native";

import { AppBar } from "../../components/ui/AppBar";
import { ScreenHeaderButton } from "../../components/ui/ScreenHeaderButton";
import { goToNextNeedsYou, useNextNeedsYouCount } from "../personal/needs-you-state";
import { hidesEntryPoint, PERSONAL_SHELL } from "../personal/personal-shell";
import type { AppBarAction, AppBarMenu } from "../../components/ui/AppBar.types";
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

export function ThreadHeader(props: {
  readonly title: string;
  readonly subtitle: string;
  readonly gitControls: ThreadGitControlsProps;
  readonly onReturnToThread?: () => void;
  readonly draft?: boolean;
  readonly hasThreadCwd: boolean;
  readonly inspectorMode: ThreadInspectorMode | null;
  readonly onOpenFilesInspector: () => void;
  /** The thread's scoped key, for Next; a draft has none. */
  readonly threadKey?: string;
}) {
  const gt = useGT();
  const m = useMessages();
  const goBack = useWorkspaceBackNavigation();
  const { toggleAuxiliaryPane, startNewTask } = useAdaptiveWorkspaceLayout();
  const { panes } = useWorkspacePaneState();
  const gitMenu = useThreadGitMenuDefinition(props.gitControls);
  const terminalMenu = threadTerminalMenu(props.gitControls, m);
  const nextCount = useNextNeedsYouCount(props.threadKey ?? null);
  const filesVisible = props.inspectorMode === "files" && panes.auxiliaryPaneVisible;
  const actions: AppBarAction[] =
    props.hasThreadCwd && !hidesEntryPoint("files")
      ? [
          {
            accessibilityLabel: filesVisible ? gt("Close files") : gt("Open files"),
            icon: "folder",
            selected: filesVisible,
            disabled: !props.gitControls.canOpenFiles,
            separateBackground: false,
            onPress: filesVisible ? toggleAuxiliaryPane : props.onOpenFilesInspector,
          },
        ]
      : [];
  const menus = [
    hidesEntryPoint("git") ? null : gitMenu,
    hidesEntryPoint("terminal") ? null : terminalMenu,
  ].filter((menu): menu is AppBarMenu => menu !== null);
  // "Next · n": the oldest other thread waiting on the user; hidden while none does.
  const nextButton =
    PERSONAL_SHELL && nextCount > 0 && props.threadKey !== undefined ? (
      <ScreenHeaderButton
        accessibilityLabel={gt("Next thread that needs you ({count})", { count: nextCount })}
        label={gt("Next · {count}", {
          count: nextCount,
          $context: "button: open the next thread that needs you",
        })}
        onPress={goToNextNeedsYou}
        separateBackground
      />
    ) : null;

  return (
    <AppBar
      title={props.title}
      subtitle={props.subtitle}
      onBackToList={goBack}
      onCompose={props.draft ? undefined : startNewTask}
      backInSplitView={
        props.onReturnToThread
          ? {
              accessibilityLabel: gt("Return to chat"),
              icon: "chevron.left",
              onPress: props.onReturnToThread,
            }
          : undefined
      }
      actions={actions}
      menus={menus}
      trailing={nextButton}
      hideBottomBorder
    />
  );
}
