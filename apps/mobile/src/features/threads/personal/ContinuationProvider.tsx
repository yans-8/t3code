import type { ReactNode } from "react";
import type { ThreadDetailScreenProps } from "../ThreadDetailScreen";
import { ContinuationContext, useContextWindowContinue } from "./ContextRing";
export function ContinuationProvider({
  screen,
  children,
}: {
  screen: ThreadDetailScreenProps;
  children: ReactNode;
}) {
  const continuation = useContextWindowContinue({
    environmentId: screen.environmentId,
    shell: screen.selectedThread,
    serverConfig: screen.serverConfig,
    canOperate: screen.canOperateThread && !screen.draftMode && screen.queuedRunEdit === null,
    atStoppingPoint:
      !screen.activeThreadBusy &&
      screen.activePendingApprovals.length === 0 &&
      screen.activePendingUserInput === null &&
      screen.selectedThreadQueueCount === 0 &&
      screen.selectedThread.pendingBackgroundTasks.length === 0 &&
      screen.selectedThread.latestRun?.status !== "running",
  });
  return (
    <ContinuationContext.Provider value={continuation}>{children}</ContinuationContext.Provider>
  );
}
