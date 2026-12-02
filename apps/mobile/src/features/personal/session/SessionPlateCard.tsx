import { createContext, useContext, useMemo, useRef, useState } from "react";
import { Pressable, View } from "react-native";
import { useGT } from "gt-react-native";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { readSessionPlate, type SessionPlate } from "@t3tools/client-runtime/personal/session-mode";
import {
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  CommandId,
  MessageId,
  AuthOrchestrationReadScope,
  sessionThreadTag,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import { sessionPlateInventory } from "./sessionPlateInventory";
import { refreshArchivedThreadsForEnvironment } from "../../archive/useArchivedThreadSnapshots";
import { plateThreadId, resolvePlateLane } from "./sessionPlateLane";
import { useQuietThreadShell } from "../../../state/entities";
import {
  readEnvironmentScope,
  readEnvironmentScopeDenied,
  useEnvironmentScope,
  useEnvironmentScopeDenied,
} from "../../../state/session";
import { threadEnvironment } from "../../../state/threads";
import { appAtomRegistry } from "../../../state/atom-registry";
import { useAtomCommand } from "../../../state/use-atom-command";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { SessionPinnedCard, type SessionPinnedCardProps } from "./SessionPinnedCard";

function requireSuccess(result: AtomCommandResult<unknown, unknown>) {
  if (result._tag !== "Success") throw squashAtomCommandFailure(result);
}

export const OpenPlateLaneContext = createContext<(ref: ScopedThreadRef) => void>(() => {});

export function SessionPlateCard(props: SessionPinnedCardProps) {
  const plate = useMemo(() => readSessionPlate(props.text), [props.text]);
  if (!plate || props.streaming) return <SessionPinnedCard {...props} />;
  return (
    <View className="gap-2">
      {plate.before ? <SessionPinnedCard {...props} text={plate.before} /> : null}
      <PlateActions coordinator={props.threadRef} plate={plate} />
      {plate.after ? <SessionPinnedCard {...props} text={plate.after} /> : null}
    </View>
  );
}

function PlateActions({
  plate,
  coordinator,
}: {
  readonly plate: SessionPlate;
  readonly coordinator: ScopedThreadRef;
}) {
  const gt = useGT();
  const onOpen = useContext(OpenPlateLaneContext);
  const shell = useQuietThreadShell(coordinator);
  const sessionTag = sessionThreadTag(coordinator.threadId);
  const { environmentId } = coordinator;
  const inventoryAtom = sessionPlateInventory(environmentId);
  const inventory = useAtomValue(inventoryAtom);
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const readDenied = useEnvironmentScopeDenied(environmentId, AuthOrchestrationReadScope);
  const canWrite = inventory.live && canOperate;
  const rows = useMemo(
    () =>
      plate.rows.map((row) => ({
        row,
        stable: plateThreadId(coordinator.threadId, row.identity),
        titleId: plateThreadId(coordinator.threadId, row.title),
        uniqueTitle: !plate.rows.some(
          (other) => other.title === row.title && other.identity !== row.identity,
        ),
      })),
    [plate, coordinator.threadId],
  );
  const rowIds = useMemo(
    () => new Set(rows.flatMap((item) => [item.stable, item.titleId])),
    [rows],
  );
  const lanes = inventory.lanes.filter(
    (lane) => rowIds.has(lane.id) || lane.tags?.includes(sessionTag),
  );
  const start = useAtomCommand(threadEnvironment.startTurn, { reportFailure: false });
  const tag = useAtomCommand(threadEnvironment.setTag, { reportFailure: false });
  const unsettle = useAtomCommand(threadEnvironment.unsettle, { reportFailure: false });
  const unarchive = useAtomCommand(threadEnvironment.unarchive, { reportFailure: false });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const pending = useRef(false);
  const open = async (
    item: (typeof rows)[number],
    displayed: ReturnType<typeof resolvePlateLane>,
  ) => {
    if (pending.current || readEnvironmentScopeDenied(environmentId, AuthOrchestrationReadScope))
      return;
    const { row, stable, uniqueTitle, titleId } = item;
    const latest = appAtomRegistry.get(inventoryAtom);
    const current = resolvePlateLane(
      latest.lanes,
      coordinator.threadId,
      stable,
      row.title,
      uniqueTitle,
      titleId,
    );
    if (
      (displayed.action !== "start" && current.threadId !== displayed.threadId) ||
      current.action === "unavailable" ||
      (current.action !== "open" &&
        (displayed.action !== current.action || displayed.threadId !== current.threadId))
    )
      return;
    const { threadId } = current;
    const ref = scopeThreadRef(environmentId, threadId);
    if (current.action === "open") {
      onOpen(ref);
      return;
    }
    if (
      !shell ||
      !latest.live ||
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope) ||
      !latest.complete
    )
      return;
    pending.current = true;
    setBusy(row.identity);
    setError("");
    const applyLaneAction = async () => {
      if (current.action === "start") {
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
                "\n\nSession thread: " +
                coordinator.threadId,
              attachments: [],
            },
          },
        });
        requireSuccess(result);
        for (const value of [sessionTag, "task:" + stable]) {
          const result = await tag({
            environmentId,
            input: { threadId, tag: value, tagged: true },
          });
          requireSuccess(result);
        }
      } else {
        if (current.archived) {
          const r = await unarchive({ environmentId, input: { threadId } });
          requireSuccess(r);
          refreshArchivedThreadsForEnvironment(environmentId);
        }
        if (current.settled) {
          const r = await unsettle({ environmentId, input: { threadId, reason: "user" } });
          requireSuccess(r);
        }
      }
      onOpen(ref);
    };
    await applyLaneAction().catch((cause: unknown) => {
      setError(cause instanceof Error ? cause.message : gt("Could not open this task lane."));
    });
    pending.current = false;
    setBusy(null);
  };

  return (
    <View className="gap-1">
      {rows.map((item, index) => {
        const { row, stable, uniqueTitle, titleId } = item;
        const lane = resolvePlateLane(
          lanes,
          coordinator.threadId,
          stable,
          row.title,
          uniqueTitle,
          titleId,
        );
        const action =
          lane.action === "open"
            ? gt("Open")
            : lane.action === "reopen"
              ? gt("Reopen")
              : lane.action === "start"
                ? gt("Start")
                : gt("Unavailable");
        const disabled =
          busy !== null ||
          readDenied ||
          lane.action === "unavailable" ||
          (lane.action !== "open" && (!canWrite || !shell || !inventory.complete));
        return (
          <Pressable
            key={JSON.stringify([row.identity, index])}
            disabled={disabled}
            accessibilityRole="button"
            accessibilityState={{ disabled, busy: busy === row.identity }}
            onPress={() => void open(item, lane)}
            className="min-h-11 flex-row items-center gap-2 rounded-xl bg-subtle px-3 py-2"
          >
            <View className="min-w-0 flex-1 gap-1">
              <Text textRole="headline">{row.title}</Text>
              <View className="flex-row flex-wrap gap-x-3 gap-y-0.5">
                {plate.headers.map((header, index) => {
                  const value = row.cells[index];
                  return value && value !== row.title && header !== "#" ? (
                    <Text
                      key={header}
                      textRole="caption"
                      className="max-w-full text-foreground-muted"
                    >
                      {header} · {value}
                    </Text>
                  ) : null;
                })}
              </View>
            </View>
            <Text
              textRole="caption"
              className={disabled ? "text-foreground-muted opacity-60" : "text-foreground-muted"}
            >
              {action}
            </Text>
            {disabled ? null : (
              <SymbolView name="chevron.right" size={13} tintColorClassName="accent-icon-subtle" />
            )}
          </Pressable>
        );
      })}
      {error ? (
        <Text selectable textRole="footnote" className="text-warning-foreground">
          {error}
        </Text>
      ) : null}
    </View>
  );
}
