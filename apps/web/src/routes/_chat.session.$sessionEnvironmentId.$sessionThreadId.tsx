import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { createFileRoute } from "@tanstack/react-router";

import { useEffect } from "react";
import { SessionModeView } from "../components/sessionMode/SessionModeView";

// Not `environmentId` and `threadId`: the chat layout shows the thread view for those params.
export const Route = createFileRoute("/_chat/session/$sessionEnvironmentId/$sessionThreadId")({
  validateSearch: (raw: Record<string, unknown>): { pane?: string } =>
    typeof raw.pane === "string" && raw.pane ? { pane: raw.pane } : {},
  component: function SessionModeRoute() {
    const params = Route.useParams();
    const { pane } = Route.useSearch();
    const navigate = Route.useNavigate();
    const key =
      "t3.workbench.pane:" + JSON.stringify([params.sessionEnvironmentId, params.sessionThreadId]);
    const remembered = () => {
      try {
        return window.localStorage.getItem(key) || undefined;
      } catch {
        return undefined;
      }
    };
    // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- stores this device's last explicitly visited lane, including notification deep links
    useEffect(() => {
      if (pane) {
        try {
          window.localStorage.setItem(key, pane);
        } catch {
          /* URL navigation still works. */
        }
      }
    }, [key, pane]);
    const selected = pane ?? remembered();
    return (
      <SessionModeView
        key={`${params.sessionEnvironmentId}:${params.sessionThreadId}`}
        pane={selected}
        onSelectPane={(next) => void navigate({ search: { pane: next ?? "plate" }, replace: true })}
        coordinatorRef={scopeThreadRef(
          EnvironmentId.make(params.sessionEnvironmentId),
          ThreadId.make(params.sessionThreadId),
        )}
      />
    );
  },
});
