import { useGT } from "gt-react-native";

import { useWorkspaceStartMenu } from "../../personal/playbooks/StartMenuChip";
import { PERSONAL_SHELL } from "../../personal/personal-shell";
import { useAdaptiveWorkspaceLayout } from "../adaptive-workspace-context";
import { useWorkspaceTabControls, useWorkspaceTabsSelector } from "./WorkspaceTabsContext";

/** What the compose button starts on the selected tab; null where the tab has nothing to start. */
export function useWorkspaceCompose() {
  const gt = useGT();
  const workspace = useWorkspaceTabControls();
  const composeSelected = useWorkspaceTabsSelector(
    (state) =>
      state.selectedTab === "threads" || (PERSONAL_SHELL && state.selectedTab === "needsYou"),
  );
  const { startNewTask } = useAdaptiveWorkspaceLayout();
  const start = useWorkspaceStartMenu();
  if (!workspace || workspace.settingsOpen || composeSelected !== true) return null;
  return {
    label: gt`New chat`,
    onPress: startNewTask,
    menu: PERSONAL_SHELL ? start?.menu : undefined,
    start: PERSONAL_SHELL ? start : null,
  } as const;
}
