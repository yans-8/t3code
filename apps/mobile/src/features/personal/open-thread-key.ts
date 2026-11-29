import type { NavigationState } from "@react-navigation/native";

import { workspaceRoutesOf } from "../layout/workspace-overlay-routes";

/** The thread the workspace shows, as a scoped key; sheets and modals over it don't count. */
export function openThreadKeyFromState(
  state: Pick<NavigationState, "routes" | "index"> | undefined,
): string | null {
  if (!state) return null;
  const { workspace } = workspaceRoutesOf(state.routes.slice(0, state.index + 1));
  const top = workspace.at(-1);
  if (top?.name !== "Thread") return null;
  const params = top.params as
    | { readonly environmentId?: unknown; readonly threadId?: unknown }
    | undefined;
  return typeof params?.environmentId === "string" && typeof params.threadId === "string"
    ? `${params.environmentId}:${params.threadId}`
    : null;
}
