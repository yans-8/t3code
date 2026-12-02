import { plateLaneIdentity } from "@t3tools/client-runtime/personal/session-mode";
import { ThreadId, sessionThreadTag, type OrchestrationV2ThreadShell } from "@t3tools/contracts";
import { hashTelemetryId } from "@t3tools/shared/telemetryId";

type Lane = Pick<
  OrchestrationV2ThreadShell,
  "id" | "title" | "tags" | "archivedAt" | "settledOverride" | "deletedAt"
>;

export function plateThreadId(coordinator: ThreadId, identity: string) {
  return ThreadId.make(
    "plate-" + hashTelemetryId(plateLaneIdentity(coordinator, identity)).slice(0, 32),
  );
}

export function resolvePlateLane(
  lanes: readonly Lane[],
  coordinator: ThreadId,
  stable: ThreadId,
  title: string,
  uniqueTitle: boolean,
  titleId: ThreadId,
) {
  const session = sessionThreadTag(coordinator);
  const rowTag = "task:" + stable;
  const exact = lanes.filter(
    (lane) => lane.id === stable || (lane.tags?.includes(rowTag) && lane.tags.includes(session)),
  );
  const matches = exact.length
    ? exact
    : lanes.filter(
        (lane) =>
          lane.id !== coordinator &&
          !lane.deletedAt &&
          (lane.id === titleId ||
            (lane.tags?.includes(session) &&
              (lane.tags.includes("task:" + titleId) ||
                (lane.title === title &&
                  !lane.tags.some((tag) => tag.startsWith("task:plate-")) &&
                  !lane.id.startsWith("plate-"))))),
      );
  const lane = matches[0];
  if (!lane) return { action: "start", threadId: stable } as const;
  if (
    matches.length > 1 ||
    (!exact.length && !uniqueTitle) ||
    lane.deletedAt ||
    lane.id === coordinator
  )
    return { action: "unavailable", threadId: lane.id } as const;
  return {
    action: lane.archivedAt || lane.settledOverride === "settled" ? "reopen" : "open",
    threadId: lane.id,
    archived: lane.archivedAt !== null,
    settled: lane.settledOverride === "settled",
  } as const;
}
