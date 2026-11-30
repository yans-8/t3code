import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  CommandId,
  MessageId,
  ThreadId,
  sessionThreadTag,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { useRouter } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { useRef, useState } from "react";
import { readThreadShell, useQuietThreadShell, useQuietThreadShells } from "../../state/entities";
import { useEnvironmentScope } from "../../state/session";
import { threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { Button } from "../ui/button";
import { openSessionMode } from "./sessionModeNavigation";
import { plateLaneId, type SessionPlate } from "./sessionPlate";
import ChatMarkdown from "../ChatMarkdown";

export function SessionPlateTable({
  plate,
  coordinator,
}: {
  readonly plate: SessionPlate;
  readonly coordinator: ScopedThreadRef;
}) {
  const gt = useGT();
  const router = useRouter();
  const shell = useQuietThreadShell(coordinator);
  const threads = useQuietThreadShells();
  const sessionTag = sessionThreadTag(coordinator.threadId);
  const atlasPlate =
    plate.headers.map((header) => header.trim().toLowerCase()).join("|") === "#|item|deal|needs";
  const lanes = threads.filter(
    (thread) =>
      thread.environmentId === coordinator.environmentId &&
      !thread.deletedAt &&
      thread.source.tags?.includes(sessionTag),
  );
  const canOperate = useEnvironmentScope(coordinator.environmentId, AuthOrchestrationOperateScope);
  const start = useOrchestrationCommand(threadEnvironment.startTurn, { reportFailure: false });
  const tag = useOrchestrationCommand(threadEnvironment.setTag, { reportFailure: false });
  const unsettle = useOrchestrationCommand(threadEnvironment.unsettle, { reportFailure: false });
  const unarchive = useOrchestrationCommand(threadEnvironment.unarchive, { reportFailure: false });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const pending = useRef(false);
  const open = async (row: SessionPlate["rows"][number]) => {
    if (!shell || pending.current) return;
    pending.current = true;
    setBusy(row.identity);
    setError("");
    const navigate = async () => {
      const stable = plateLaneId(coordinator.threadId, row.identity);
      const rowTag = "task:" + stable;
      const existing =
        lanes.find((l) => l.source.tags?.includes(rowTag)) ??
        lanes.find((l) => l.title === row.title);
      const threadId = existing?.id ?? ThreadId.make(stable);
      const ref = scopeThreadRef(coordinator.environmentId, threadId);
      const current = readThreadShell(ref);
      const environmentId = coordinator.environmentId;
      if (!current && !existing) {
        const result = await start({
          environmentId,
          input: {
            threadId,
            commandId: CommandId.make(stable + "-start"),
            modelSelection: shell.modelSelection,
            runtimeMode: shell.runtimeMode,
            interactionMode: shell.interactionMode,
            bootstrap: {
              createThread: {
                projectId: shell.projectId,
                title: row.title,
                modelSelection: shell.modelSelection,
                runtimeMode: shell.runtimeMode,
                interactionMode: shell.interactionMode,
                branch: shell.branch,
                worktreePath: shell.worktreePath,
                createdAt: new Date().toISOString(),
              },
            },
            message: {
              messageId: MessageId.make(stable + "-request"),
              role: "user",
              text:
                gt(
                  "Prepare this Session task using its existing context and prepared work. Show any decision or outgoing draft for review.",
                ) +
                "\n\n" +
                plate.headers.map((h, i) => h + ": " + row.cells[i]).join("\n") +
                (atlasPlate
                  ? "\n\nUse the atlas-session skill's Lane workflow. Match this row to the current Atlas desk before acting and settle after verifying completion."
                  : "") +
                "\n\nSession thread: " +
                coordinator.threadId,
              attachments: [],
            },
          },
        });
        if (result._tag === "Failure") throw squashAtomCommandFailure(result);
      }
      if (current?.archivedAt) {
        const r = await unarchive({ environmentId, input: { threadId } });
        if (r._tag === "Failure") throw squashAtomCommandFailure(r);
      }
      if (current?.settledOverride === "settled") {
        const r = await unsettle({ environmentId, input: { threadId, reason: "user" } });
        if (r._tag === "Failure") throw squashAtomCommandFailure(r);
      }
      for (const value of atlasPlate
        ? [sessionTag, rowTag, "atlas:plate-item"]
        : [sessionTag, rowTag]) {
        if (current?.source.tags?.includes(value)) continue;
        const result = await tag({ environmentId, input: { threadId, tag: value, tagged: true } });
        if (result._tag === "Failure") throw squashAtomCommandFailure(result);
      }
      await openSessionMode(router, coordinator, ref);
    };
    try {
      await navigate();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : gt("Could not open this task lane."));
    }
    pending.current = false;
    setBusy(null);
  };
  return (
    <div>
      {plate.before && <ChatMarkdown text={plate.before} cwd={undefined} threadRef={coordinator} />}
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr>
              {plate.headers.map((h) => (
                <th className="p-2" key={h}>
                  {h}
                </th>
              ))}
              <th className="p-2">{gt("Lane")}</th>
            </tr>
          </thead>
          <tbody>
            {plate.rows.map((row) => {
              const stable = plateLaneId(coordinator.threadId, row.identity);
              const ready = lanes.some(
                (lane) =>
                  lane.id === stable ||
                  lane.source.tags?.includes("task:" + stable) ||
                  lane.title === row.title,
              );
              const action = ready ? gt("Open") : gt("Start");
              return (
                <tr className="border-t" key={row.identity}>
                  {row.cells.map((c, i) => (
                    <td className="p-2" key={plate.headers[i]}>
                      <ChatMarkdown inline text={c} cwd={undefined} threadRef={coordinator} />
                    </td>
                  ))}
                  <td className="p-2">
                    <Button
                      size="xs"
                      variant="outline"
                      disabled={!canOperate || busy !== null}
                      aria-label={action + " " + row.title}
                      onClick={() => void open(row)}
                    >
                      {busy === row.identity ? gt("Opening…") : action}
                    </Button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {plate.after && <ChatMarkdown text={plate.after} cwd={undefined} threadRef={coordinator} />}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
