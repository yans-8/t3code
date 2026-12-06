import { useAtomValue } from "@effect/atom-react";
import { createEnvironmentShellSummaryAtom } from "@t3tools/client-runtime/state/shell";
import { Atom } from "effect/reactivity";

import { environmentShell } from "./shell";
import {
  isEnvironmentShellPending,
  projectWorkspaceState,
  type WorkspaceState,
} from "./workspaceModel";
import { environmentCatalog } from "../connection/catalog";
import { environmentPresentations } from "./presentation";
import { createWorkspaceConnectionAtoms } from "./workspace-connection-atoms";

export const workspaceConnections = createWorkspaceConnectionAtoms({
  catalogValueAtom: environmentCatalog.catalogValueAtom,
  networkStatusValueAtom: environmentCatalog.networkStatusValueAtom,
  presentationAtom: environmentPresentations.presentationAtom,
});

const environmentShellSummaryAtom = createEnvironmentShellSummaryAtom({
  catalogValueAtom: environmentCatalog.catalogValueAtom,
  shellStateValueAtom: environmentShell.stateValueAtom,
  leftOutEnvironmentIdsAtom: workspaceConnections.leftOutEnvironmentIdsAtom,
});

// A disconnected environment's retries also leave its shell synchronizing.
const hasSyncingConnectedEnvironmentAtom = Atom.make((get) =>
  get(workspaceConnections.environmentsAtom).some(
    (environment) =>
      environment.isEnabled &&
      environment.connectionState === "connected" &&
      isEnvironmentShellPending(get(environmentShell.stateValueAtom(environment.environmentId))),
  ),
).pipe(Atom.withLabel("mobile:has-syncing-connected-environment"));

export function useWorkspaceEnvironments() {
  return useAtomValue(workspaceConnections.environmentsAtom);
}

export function useWorkspaceConnectionState() {
  return useAtomValue(workspaceConnections.stateAtom);
}

export function useConnectionsReady() {
  return useAtomValue(workspaceConnections.isReadyAtom);
}

function sameWorkspaceState(left: WorkspaceState, right: WorkspaceState): boolean {
  return (
    left.isLoadingConnections === right.isLoadingConnections &&
    left.hasConnections === right.hasConnections &&
    left.hasReadyEnvironment === right.hasReadyEnvironment &&
    left.hasConnectingEnvironment === right.hasConnectingEnvironment &&
    left.connectionState === right.connectionState &&
    left.connectionError === right.connectionError &&
    left.i18nConnectionError === right.i18nConnectionError &&
    left.networkStatus === right.networkStatus &&
    left.hasLoadedShellSnapshot === right.hasLoadedShellSnapshot &&
    left.hasPendingShellSnapshot === right.hasPendingShellSnapshot &&
    left.hasSyncingConnectedEnvironment === right.hasSyncingConnectedEnvironment &&
    left.shellSnapshotError === right.shellSnapshotError &&
    left.connectingEnvironments.length === right.connectingEnvironments.length &&
    left.connectingEnvironments.every(
      (environment, index) => environment === right.connectingEnvironments[index],
    )
  );
}

let previousWorkspaceState: WorkspaceState | null = null;

export const workspaceStateAtom = Atom.make((get) => {
  const next = projectWorkspaceState({
    isReady: get(workspaceConnections.isReadyAtom),
    networkStatus: get(environmentCatalog.networkStatusValueAtom),
    environments: get(workspaceConnections.environmentsAtom),
    shellSummary: get(environmentShellSummaryAtom),
    hasSyncingConnectedEnvironment: get(hasSyncingConnectedEnvironmentAtom),
  });
  if (previousWorkspaceState !== null && sameWorkspaceState(previousWorkspaceState, next)) {
    return previousWorkspaceState;
  }
  previousWorkspaceState = next;
  return next;
}).pipe(Atom.withLabel("mobile:workspace-state"));

export function useWorkspaceState() {
  return {
    environments: useWorkspaceEnvironments(),
    state: useAtomValue(workspaceStateAtom),
  };
}
