import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { createFileRoute } from "@tanstack/react-router";

import { SessionModeView } from "../components/sessionMode/SessionModeView";

// Not `environmentId` and `threadId`: the chat layout shows the thread view for those params.
export const Route = createFileRoute("/_chat/session/$sessionEnvironmentId/$sessionThreadId")({
  component: function SessionModeRoute() {
    const params = Route.useParams();
    return (
      <SessionModeView
        key={`${params.sessionEnvironmentId}:${params.sessionThreadId}`}
        coordinatorRef={scopeThreadRef(
          EnvironmentId.make(params.sessionEnvironmentId),
          ThreadId.make(params.sessionThreadId),
        )}
      />
    );
  },
});
