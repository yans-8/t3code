import { createContext, useContext, useRef, useState } from "react";
import { Pressable, View } from "react-native";
import { useGT } from "gt-react-native";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  readSessionPlate,
  plateLaneIdentity,
  type SessionPlate,
} from "@t3tools/client-runtime/personal/session-mode";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  CommandId,
  MessageId,
  ThreadId,
  sessionThreadTag,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { CryptoDigestAlgorithm, digestStringAsync } from "expo-crypto";
import { useQuietThreadShell, useThreadShells } from "../../../state/entities";
import { useEnvironmentScope } from "../../../state/session";
import { threadEnvironment, environmentThreadShells } from "../../../state/threads";
import { appAtomRegistry } from "../../../state/atom-registry";
import { useAtomCommand } from "../../../state/use-atom-command";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { SessionPinnedCard, type SessionPinnedCardProps } from "./SessionPinnedCard";

export const OpenPlateLaneContext = createContext<(ref: ScopedThreadRef) => void>(() => {});

export function SessionPlateCard(props: SessionPinnedCardProps) {
  const plate = readSessionPlate(props.text);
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
  const threads = useThreadShells();
  const sessionTag = sessionThreadTag(coordinator.threadId);
  const lanes = threads.filter(
    (thread) =>
      thread.environmentId === coordinator.environmentId &&
      !thread.deletedAt &&
      thread.source.tags?.includes(sessionTag),
  );
  const canOperate = useEnvironmentScope(coordinator.environmentId, AuthOrchestrationOperateScope);
  const start = useAtomCommand(threadEnvironment.startTurn, { reportFailure: false });
  const tag = useAtomCommand(threadEnvironment.setTag, { reportFailure: false });
  const unsettle = useAtomCommand(threadEnvironment.unsettle, { reportFailure: false });
  const unarchive = useAtomCommand(threadEnvironment.unarchive, { reportFailure: false });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const pending = useRef(false);
  const open = async (row: SessionPlate["rows"][number]) => {
    if (!shell || pending.current) return;
    pending.current = true;
    setBusy(row.identity);
    setError("");
    const navigate = async () => {
      const stable =
        "plate-" +
        (
          await digestStringAsync(
            CryptoDigestAlgorithm.SHA256,
            plateLaneIdentity(coordinator.threadId, row.identity),
          )
        ).slice(0, 32);
      const rowTag = "task:" + stable;
      const existing =
        lanes.find((l) => l.source.tags?.includes(rowTag)) ??
        lanes.find((l) => l.title === row.title);
      const threadId = existing?.id ?? ThreadId.make(stable);
      const ref = scopeThreadRef(coordinator.environmentId, threadId);
      const current = appAtomRegistry.get(environmentThreadShells.threadShellAtom(ref));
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
                "\n\nSession thread: " +
                coordinator.threadId,
              attachments: [],
            },
          },
        });
        if (result._tag !== "Success") throw squashAtomCommandFailure(result);
      }
      if (current?.archivedAt) {
        const r = await unarchive({ environmentId, input: { threadId } });
        if (r._tag !== "Success") throw squashAtomCommandFailure(r);
      }
      if (current?.settledOverride === "settled") {
        const r = await unsettle({ environmentId, input: { threadId, reason: "user" } });
        if (r._tag !== "Success") throw squashAtomCommandFailure(r);
      }
      for (const value of [sessionTag, rowTag]) {
        if (current?.source.tags?.includes(value)) continue;
        const result = await tag({ environmentId, input: { threadId, tag: value, tagged: true } });
        if (result._tag !== "Success") throw squashAtomCommandFailure(result);
      }
      onOpen(ref);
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
    <View className="gap-1">
      {plate.rows.map((row) => (
        <Pressable
          key={row.identity}
          disabled={!canOperate || busy !== null}
          accessibilityRole="button"
          accessibilityHint={
            lanes.some((lane) => lane.title === row.title)
              ? gt("Open lane")
              : gt("Start or resume lane")
          }
          accessibilityState={{
            disabled: !canOperate || busy !== null,
            busy: busy === row.identity,
          }}
          onPress={() => void open(row)}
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
          <SymbolView name="chevron.right" size={13} tintColorClassName="accent-icon-subtle" />
        </Pressable>
      ))}
      {error ? (
        <Text selectable textRole="footnote" className="text-warning-foreground">
          {error}
        </Text>
      ) : null}
    </View>
  );
}
