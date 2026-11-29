import {
  contextMeterTone,
  contextUsedPercent,
} from "@t3tools/client-runtime/personal/context-meter";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  deriveLatestContextWindowSnapshot,
  latestProviderTurnTokenUsage,
} from "@t3tools/client-runtime/state/context-window";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  isListedThreadLineage,
  latestForkableRun,
  ThreadId,
  type EnvironmentId,
  type ServerConfig,
} from "@t3tools/contracts";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";
import { useResolveClassNames } from "uniwind";
import Svg, { Circle } from "react-native-svg";

import { AppText as Text } from "../../../components/ui/AppText";
import * as Dialog from "../../../components/ui/Dialog";
import { Menu } from "../../../components/ui/Menu";
import { uuidv4 } from "../../../lib/uuid";
import { threadEnvironment } from "../../../state/threads";
import { useAtomCommand } from "../../../state/use-atom-command";
import {
  useSelectedThreadProjection,
  useSelectedThreadVisibleTurnItems,
} from "../../../state/use-thread-detail";
import { useSelectWorkspaceDetail } from "../../layout/workspace/useSelectWorkspaceDetail";
import { waitForThreadShell } from "../threadForkNavigation";

const RADIUS = 8;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

function Ring(props: { readonly percent: number; readonly color: string; readonly track: string }) {
  return (
    <Svg width={20} height={20} viewBox="0 0 20 20" style={{ transform: [{ rotate: "-90deg" }] }}>
      <Circle cx={10} cy={10} r={RADIUS} fill="none" strokeWidth={2.5} stroke={props.track} />
      {props.percent > 0 ? (
        <Circle
          cx={10}
          cy={10}
          r={RADIUS}
          fill="none"
          strokeWidth={2.5}
          strokeLinecap="round"
          stroke={props.color}
          strokeDasharray={`${(Math.max(props.percent, 4) / 100) * CIRCUMFERENCE} ${CIRCUMFERENCE}`}
        />
      ) : null}
    </Svg>
  );
}

/**
 * How full the thread's context window is, beside the send button: amber from 80%, red from
 * 90%. Tapping it opens a menu whose Continue in new thread forks the work into a fresh session
 * that starts from a summary, opens it, then settles this thread. Hidden when the provider
 * reports no context limit.
 */
export function ContextRing(props: {
  readonly environmentId: EnvironmentId;
  readonly shell: EnvironmentThreadShell;
  readonly serverConfig: ServerConfig | null;
  readonly canOperate: boolean;
  /** Nothing runs, waits or queues, so continuing elsewhere interrupts nothing. */
  readonly atStoppingPoint: boolean;
}) {
  const gt = useGT();
  const messages = useMessages();
  const dangerColor = useResolveClassNames("bg-danger").backgroundColor;
  const warningColor = useResolveClassNames("bg-warning").backgroundColor;
  const mutedColor = useResolveClassNames("bg-foreground-muted").backgroundColor;
  const trackColor = useResolveClassNames("bg-border").backgroundColor;
  const projection = useSelectedThreadProjection();
  const items = useSelectedThreadVisibleTurnItems();
  const continueInNewThread = useAtomCommand(threadEnvironment.continueInNewThread, {
    label: "continue in new thread",
    reportFailure: false,
  });
  const settle = useAtomCommand(threadEnvironment.settle, { reportFailure: false });
  const selectDetail = useSelectWorkspaceDetail();
  const [continuing, setContinuing] = useState(false);

  const serverProjection =
    projection?.projection.thread.id === props.shell.id ? projection.projection : null;
  const providerThread = serverProjection?.providerThreads.find(
    (thread) => thread.id === serverProjection.thread.activeProviderThreadId,
  );
  const window = deriveLatestContextWindowSnapshot(
    serverProjection === null ? [] : items,
    latestProviderTurnTokenUsage(
      serverProjection?.providerTurns ?? [],
      serverProjection,
      providerThread,
    ),
    providerThread,
  );
  const maxTokens = window?.maxTokens != null && window.maxTokens > 0 ? window.maxTokens : null;
  const used =
    maxTokens === null || window === null
      ? null
      : contextUsedPercent({ usedTokens: window.usedTokens ?? 0, maxTokens });
  if (used === null || maxTokens === null) return null;
  const tone = contextMeterTone(used);
  const color = String(
    (tone === "error" ? dangerColor : tone === "warning" ? warningColor : mutedColor) ?? "gray",
  );

  const supported =
    isListedThreadLineage(props.shell.lineage) &&
    props.serverConfig?.environment.capabilities.threadFreshSessionFork === true;
  const sourceRun = serverProjection === null ? null : latestForkableRun(serverProjection.runs);
  const disabledReason = !props.canOperate
    ? gt("This connection cannot change threads.")
    : !props.atStoppingPoint
      ? gt("Available once the thread finishes its current work.")
      : sourceRun === null
        ? gt("Available after the first run finishes.")
        : null;

  const onContinue = async () => {
    if (sourceRun === null || disabledReason !== null || continuing) return;
    setContinuing(true);
    const targetThreadId = ThreadId.make(uuidv4());
    const result = await continueInNewThread({
      environmentId: props.environmentId,
      input: {
        sourceThreadId: props.shell.id,
        targetThreadId,
        runId: sourceRun.id,
        creationSource: "mobile",
      },
    });
    if (result._tag !== "Success") {
      setContinuing(false);
      if (!isAtomCommandInterrupted(result)) {
        Dialog.alert(
          gt("Could not continue in a new thread"),
          errorDisplayMessage(squashAtomCommandFailure(result), messages) ??
            gt("An error occurred."),
        );
      }
      return;
    }
    const opened = await waitForThreadShell(scopeThreadRef(props.environmentId, targetThreadId));
    if (opened) {
      selectDetail({
        name: "Thread",
        params: { environmentId: props.environmentId, threadId: targetThreadId },
      });
    } else {
      Dialog.alert(
        gt("The new thread did not reach this client"),
        gt("Reconnect and open it from the thread list."),
      );
    }
    const settled = await settle({
      environmentId: props.environmentId,
      input: { threadId: props.shell.id },
    });
    setContinuing(false);
    if (settled._tag !== "Success" && !isAtomCommandInterrupted(settled)) {
      Dialog.alert(gt("The previous thread stayed active"), gt("Settle it when its work is done."));
    }
  };

  const label = gt("Context: {used}% used", { used });
  const ring = (
    <View
      accessible
      accessibilityRole={supported ? "button" : "text"}
      accessibilityLabel={label}
      className="h-11 min-w-11 flex-row items-center justify-center gap-1 px-1"
    >
      <Ring percent={used} color={color} track={String(trackColor ?? "lightgray")} />
      {tone !== null ? (
        <Text
          className={
            tone === "error"
              ? "font-t3-medium text-xs tabular-nums text-danger-foreground"
              : "font-t3-medium text-xs tabular-nums text-warning-foreground"
          }
        >
          {gt("{used}%", { used, $context: "context window percent used, compact" })}
        </Text>
      ) : null}
    </View>
  );
  if (!supported) return ring;
  return (
    <Menu
      accessibilityLabel={label}
      title={gt("{used} of {max} tokens", {
        used: (window?.usedTokens ?? 0).toLocaleString(),
        max: maxTokens.toLocaleString(),
      })}
      actions={[
        {
          id: "continue-in-new-thread",
          title: continuing ? gt("Continuing…") : gt("Continue in new thread"),
          ...(disabledReason === null ? {} : { subtitle: disabledReason }),
          image: "plus.bubble",
          attributes: { disabled: disabledReason !== null || continuing },
        },
      ]}
      onPressAction={({ nativeEvent }) => {
        if (nativeEvent.event === "continue-in-new-thread") void onContinue();
      }}
    >
      {ring}
    </Menu>
  );
}
