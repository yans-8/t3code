import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { EnvironmentId, type ScopedThreadRef, ThreadId } from "@t3tools/contracts";
import type { AnyRouter } from "@tanstack/react-router";
import { msg } from "gt-react";

import { getClientSettings } from "../../hooks/useSettings";
import { createNewThreadHandler, readNewThreadContext } from "../../hooks/useHandleNewThread";
import { m } from "../../i18n/messages";
import { resolveThreadActionProjectRef } from "../../lib/chatThreadActions";
import { queuePlaybookLaunch } from "../../playbookLaunchStore";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { environmentThreadShells } from "../../state/threads";
import { buildThreadRouteParams, resolveThreadRouteTarget } from "../../threadRoutes";
import { toastManager } from "../ui/toast";
import type { ThreadNotificationTarget } from "../ThreadNotificationCoordinator.logic";

function sessionRouteParams(ref: ScopedThreadRef) {
  return { sessionEnvironmentId: ref.environmentId, sessionThreadId: ref.threadId };
}

function routeParams(router: AnyRouter): Partial<Record<string, string>> {
  return router.state.matches.at(-1)?.params ?? {};
}

export function sessionCoordinatorRefFromParams(params: {
  readonly sessionEnvironmentId?: string | undefined;
  readonly sessionThreadId?: string | undefined;
}): ScopedThreadRef | null {
  const { sessionEnvironmentId, sessionThreadId } = params;
  return sessionEnvironmentId && sessionThreadId
    ? scopeThreadRef(EnvironmentId.make(sessionEnvironmentId), ThreadId.make(sessionThreadId))
    : null;
}

/** The coordinator of the open session, or null outside session mode. */
export function readSessionCoordinatorRef(router: AnyRouter): ScopedThreadRef | null {
  return sessionCoordinatorRefFromParams(routeParams(router));
}

export function openSessionMode(
  router: AnyRouter,
  coordinator: ScopedThreadRef,
  lane?: ScopedThreadRef,
  notificationTarget?: ThreadNotificationTarget,
): Promise<void> {
  return router.navigate({
    to: "/session/$sessionEnvironmentId/$sessionThreadId",
    params: sessionRouteParams(coordinator),
    ...(lane === undefined ? {} : { search: { pane: scopedThreadKey(lane) } }),
    ...(notificationTarget === undefined
      ? {}
      : { state: { threadNotificationTarget: notificationTarget } }),
  });
}

export function exitSessionMode(router: AnyRouter, coordinator: ScopedThreadRef): Promise<void> {
  return router.navigate({
    to: "/$environmentId/$threadId",
    params: buildThreadRouteParams(coordinator),
  });
}

let cancelPendingStart: () => void = () => {};

/**
 * Opens session mode once the new coordinator exists on the server, which is when its first
 * message sends. Leaving the new thread's draft or thread route gives up.
 */
function openWhenCreated(router: AnyRouter, ref: ScopedThreadRef, draftId: string): void {
  cancelPendingStart();
  const shellAtom = environmentThreadShells.threadShellAtom(ref);
  const key = scopedThreadKey(ref);
  let done = false;
  const stop = () => {
    done = true;
    unsubscribeShell();
    unsubscribeRoute();
  };
  const open = () => {
    if (done || appAtomRegistry.get(shellAtom) === null) return;
    stop();
    void openSessionMode(router, ref);
  };
  const unsubscribeShell = appAtomRegistry.subscribe(shellAtom, open);
  const unsubscribeRoute = router.subscribe("onResolved", () => {
    const params = routeParams(router);
    const target = resolveThreadRouteTarget(params);
    const onNewThread =
      target?.kind === "draft"
        ? target.draftId === draftId
        : target?.kind === "server" && scopedThreadKey(target.threadRef) === key;
    if (!onNewThread) stop();
  });
  cancelPendingStart = stop;
  open();
}

/**
 * Opens the open server thread as the coordinator. Anywhere else it starts a new thread in the
 * current or last project, sending the start prompt when there is one, and opens that.
 */
export async function startSessionMode(router: AnyRouter): Promise<void> {
  const target = resolveThreadRouteTarget(routeParams(router));
  if (target?.kind === "server") {
    await openSessionMode(router, target.threadRef);
    return;
  }
  const handleNewThread = createNewThreadHandler(router);
  const projectRef = resolveThreadActionProjectRef(readNewThreadContext(router, handleNewThread));
  if (projectRef === null) {
    toastManager.add({ type: "warning", title: m(msg("Add a project to start session mode")) });
    return;
  }
  const prompt = getClientSettings().sessionModeStartPrompt.trim();
  const opened = await handleNewThread(projectRef, prompt.length > 0 ? { prompt } : undefined);
  if (opened === null) return;
  if (prompt.length > 0) queuePlaybookLaunch(opened.draftId, "send");
  openWhenCreated(
    router,
    scopeThreadRef(projectRef.environmentId, opened.threadId),
    opened.draftId,
  );
}

export function toggleSessionMode(router: AnyRouter): Promise<void> {
  const coordinator = readSessionCoordinatorRef(router);
  return coordinator === null ? startSessionMode(router) : exitSessionMode(router, coordinator);
}
