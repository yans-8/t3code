import { useGT } from "gt-react-native";

import { PERSONAL_SHELL } from "../../personal/personal-shell";
import { useAdaptiveWorkspaceLayout } from "../adaptive-workspace-context";
import { useWorkspaceTabs } from "./WorkspaceTabsContext";

/** What the compose button starts on the selected tab; null where the tab has nothing to start. */
export function useWorkspaceCompose() {
  const gt = useGT();
  const workspace = useWorkspaceTabs();
  const { startNewTask } = useAdaptiveWorkspaceLayout();
  const tab = workspace?.state.selectedTab;
  const supportsCompose =
    workspace !== null &&
    !workspace.settingsOpen &&
    (tab === "threads" || (PERSONAL_SHELL && tab === "needsYou"));
  if (!supportsCompose) return null;
  return { label: gt("New chat"), onPress: startNewTask } as const;
}
