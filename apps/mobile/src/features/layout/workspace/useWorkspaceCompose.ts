import { useGT } from "gt-react-native";

import { useWorkspaceStartMenu } from "../../personal/playbooks/StartMenuChip";
import { PERSONAL_SHELL } from "../../personal/personal-shell";
import { useAdaptiveWorkspaceLayout } from "../adaptive-workspace-context";
import { useWorkspaceTabControls } from "./WorkspaceTabsContext";

export function useWorkspaceCompose() {
  const gt = useGT();
  const workspace = useWorkspaceTabControls();
  const { startNewTask } = useAdaptiveWorkspaceLayout();
  const start = useWorkspaceStartMenu();
  if (!workspace) return null;
  return {
    label: gt`New chat`,
    onPress: startNewTask,
    menu: PERSONAL_SHELL ? start?.menu : undefined,
    start: PERSONAL_SHELL ? start : null,
  } as const;
}
