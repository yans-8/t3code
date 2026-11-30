import { EnvironmentId } from "@t3tools/contracts";
import { createFileRoute } from "@tanstack/react-router";

import { UsagePage } from "../components/usage/UsagePage";

export const Route = createFileRoute("/_chat/usage")({
  validateSearch: (
    search: Record<string, unknown>,
  ): { view?: "limits"; machine?: EnvironmentId } => ({
    ...(search.view === "limits" ? { view: "limits" as const } : {}),
    ...(typeof search.machine === "string" && search.machine
      ? { machine: EnvironmentId.make(search.machine) }
      : {}),
  }),
  component: UsageRoute,
});

function UsageRoute() {
  const { view, machine } = Route.useSearch();
  return (
    <UsagePage
      key={`${view ?? ""}/${machine ?? ""}`}
      initialMetric={view}
      initialEnvironmentId={machine}
    />
  );
}
