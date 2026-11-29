import { SessionModeView } from "./SessionModeView";
import { SessionStartScreen } from "./SessionStartScreen";
import { useSessionCoordinator } from "./sessionState";

/**
 * The Session tab: the open session's plate and lanes, or, with none open, the recent sessions
 * and a way to start one.
 */
export function SessionRouteScreen() {
  const coordinator = useSessionCoordinator();
  return coordinator === null ? (
    <SessionStartScreen />
  ) : (
    <SessionModeView
      key={`${coordinator.environmentId}:${coordinator.threadId}`}
      coordinator={coordinator}
    />
  );
}
