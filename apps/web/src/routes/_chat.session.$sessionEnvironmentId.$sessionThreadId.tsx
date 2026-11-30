import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { createFileRoute } from "@tanstack/react-router";

import { SessionModeView } from "../components/sessionMode/SessionModeView";

// Not `environmentId` and `threadId`: the chat layout shows the thread view for those params.
export const Route = createFileRoute("/_chat/session/$sessionEnvironmentId/$sessionThreadId")({
  validateSearch: (raw: Record<string, unknown>): { pane?: string } =>
    typeof raw.pane === "string" && raw.pane ? { pane: raw.pane } : {},
  component: function SessionModeRoute() {
    const params = Route.useParams();
    const { pane } = Route.useSearch();
    const navigate = Route.useNavigate();
    return (
      <SessionModeView
        key={`${params.sessionEnvironmentId}:${params.sessionThreadId}`}
        pane={pane}
        onSelectPane={(next) =>
          void navigate({ search: next ? { pane: next } : {}, replace: true })
        }
        coordinatorRef={scopeThreadRef(
          EnvironmentId.make(params.sessionEnvironmentId),
          ThreadId.make(params.sessionThreadId),
        )}
      />
    );
  },
});
