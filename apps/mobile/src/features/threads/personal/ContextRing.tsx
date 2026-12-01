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
  AuthFilesystemWriteScope,
  CommandId,
  isListedThreadLineage,
  latestForkableRun,
  ThreadId,
  type EnvironmentId,
  type ServerConfig,
} from "@t3tools/contracts";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import * as Haptics from "../../../lib/appHaptics";
import { useGT, useMessages } from "gt-react-native";
import { useRef, useState } from "react";
import { View } from "react-native";
import { useResolveClassNames } from "uniwind";
import Svg, { Circle } from "react-native-svg";

import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../../components/ui/AppText";
import * as Dialog from "../../../components/ui/Dialog";
import { Menu } from "../../../components/ui/Menu";
import { uuidv4 } from "../../../lib/uuid";
import { useEnvironmentScope } from "../../../state/session";
import { threadEnvironment } from "../../../state/threads";
import { useAtomCommand } from "../../../state/use-atom-command";
import {
  useSelectedThreadProjection,
  useSelectedThreadVisibleTurnItems,
} from "../../../state/use-thread-detail";
import { useSelectWorkspaceDetail } from "../../layout/workspace/useSelectWorkspaceDetail";
import { readDeviceMark, writeDeviceMark } from "./deviceMarks";
import { waitForThreadShell } from "../threadForkNavigation";

const RADIUS = 7;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

function Ring(props: { readonly percent: number; readonly color: string; readonly track: string }) {
  return (
    <Svg width={18} height={18} viewBox="0 0 18 18" style={{ transform: [{ rotate: "-90deg" }] }}>
      <Circle cx={9} cy={9} r={RADIUS} fill="none" strokeWidth={2.25} stroke={props.track} />
      {props.percent > 0 ? (
        <Circle
          cx={9}
          cy={9}
          r={RADIUS}
          fill="none"
          strokeWidth={2.25}
          strokeLinecap="round"
          stroke={props.color}
          strokeDasharray={`${(Math.max(props.percent, 4) / 100) * CIRCUMFERENCE} ${CIRCUMFERENCE}`}
        />
      ) : null}
    </Svg>
  );
}

export function useContextWindowContinue(input: {
  readonly environmentId: EnvironmentId;
  readonly shell: EnvironmentThreadShell;
  readonly serverConfig: ServerConfig | null;
  readonly canOperate: boolean;
  readonly atStoppingPoint: boolean;
}) {
  const gt = useGT();
  const messages = useMessages();
  const projection = useSelectedThreadProjection();
  const items = useSelectedThreadVisibleTurnItems();
  const continueInNewThread = useAtomCommand(threadEnvironment.continueInNewThread, {
    label: "continue in new thread",
    reportFailure: false,
  });
  const continueWithContext = useAtomCommand(threadEnvironment.continueWithContextReview, {
    reportFailure: false,
  });
  const canReviewContext = useEnvironmentScope(input.environmentId, AuthFilesystemWriteScope);
  const selectDetail = useSelectWorkspaceDetail();
  const [continuing, setContinuing] = useState(false);
  const continuingRef = useRef(false);

  const serverProjection =
    projection?.projection.thread.id === input.shell.id ? projection.projection : null;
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

  const supported =
    isListedThreadLineage(input.shell.lineage) &&
    input.serverConfig?.environment.capabilities.threadFreshSessionFork === true;
  const sourceRun = serverProjection === null ? null : latestForkableRun(serverProjection.runs);
  const disabledReason = !input.canOperate
    ? gt("This connection cannot change threads.")
    : !input.atStoppingPoint
      ? gt("Available once the thread finishes its current work.")
      : sourceRun === null
        ? gt("Available after the first run finishes.")
        : null;

  const reviewDisabledReason =
    disabledReason ??
    (canReviewContext ? null : gt("This connection cannot save project context."));

  const retryMark =
    "t3code:continuation-context:" +
    JSON.stringify([input.environmentId, input.shell.id, sourceRun?.id]);
  const reviewContext = async (targetThreadId: ThreadId, retryContextOnly: boolean) => {
    const result = await continueWithContext({
      environmentId: input.environmentId,
      input: {
        threadId: input.shell.id,
        targetThreadId,
        commandId: CommandId.make(uuidv4()),
        ...(retryContextOnly ? { retryContextOnly: true } : {}),
      },
    });
    if (result._tag !== "Success") {
      reportFailure(
        result,
        retryContextOnly
          ? gt("Could not retry the context save")
          : gt("Could not continue in a new thread"),
      );
      return;
    }
    const successor = result.value.targetThreadId;
    if (result.value.sourceArchived) writeDeviceMark(retryMark, null);
    else writeDeviceMark(retryMark, successor);
    if (!retryContextOnly) await openThread(successor);
    if (result.value.sourceArchived) return;

    const { status, error } = result.value.contextUpdate;
    const retry = status === "failed" || status === "not_configured";
    Dialog.alert(
      gt("New thread ready · original still active"),
      status === "not_configured"
        ? gt("Choose a project context file in project settings on Mac, then retry here.")
        : (error ??
            (retry
              ? gt("Project context was not updated")
              : gt("The original could not be archived."))),
      retry
        ? [
            { text: gt("Close"), style: "cancel" },
            {
              text: gt("Retry context save"),
              onPress: () => void runContinuation(() => reviewContext(successor, true)),
            },
          ]
        : undefined,
    );
  };

  const reportFailure = (
    result: Exclude<
      Awaited<ReturnType<typeof continueWithContext | typeof continueInNewThread>>,
      { _tag: "Success" }
    >,
    title: string,
  ) => {
    if (!isAtomCommandInterrupted(result)) {
      Dialog.alert(
        title,
        errorDisplayMessage(squashAtomCommandFailure(result), messages) ?? gt("An error occurred."),
      );
    }
  };

  const openThread = async (targetThreadId: ThreadId) => {
    if (await waitForThreadShell(scopeThreadRef(input.environmentId, targetThreadId))) {
      selectDetail({
        name: "Thread",
        params: { environmentId: input.environmentId, threadId: targetThreadId },
      });
    } else {
      Dialog.alert(
        gt("The new thread did not reach this client"),
        gt("Reconnect and open it from the thread list."),
      );
    }
  };

  const runContinuation = async (action: () => Promise<void>) => {
    if (continuingRef.current) return;
    continuingRef.current = true;
    setContinuing(true);
    const failure = await action().then(
      () => null,
      (error: unknown) => ({ error }),
    );
    continuingRef.current = false;
    setContinuing(false);
    if (failure) {
      Dialog.alert(
        gt("Could not continue in a new thread"),
        errorDisplayMessage(failure.error, messages) ?? gt("An error occurred."),
      );
    }
  };

  const onContinue = async (mode: "review" | "keep" = "review") => {
    if (sourceRun === null || (mode === "review" ? reviewDisabledReason : disabledReason) !== null)
      return;
    void Haptics.selectionAsync();
    const targetThreadId = ThreadId.make(uuidv4());
    await runContinuation(async () => {
      if (mode === "review") {
        const saved = readDeviceMark(retryMark);
        if (typeof saved === "string" && saved.length > 0)
          await reviewContext(ThreadId.make(saved), true);
        else await reviewContext(targetThreadId, false);
        return;
      }
      const result = await continueInNewThread({
        environmentId: input.environmentId,
        input: {
          sourceThreadId: input.shell.id,
          targetThreadId,
          runId: sourceRun.id,
          creationSource: "mobile",
        },
      });
      if (result._tag === "Success") await openThread(targetThreadId);
      else reportFailure(result, gt("Could not continue in a new thread"));
    });
  };

  return {
    used,
    usedTokens: window?.usedTokens ?? 0,
    maxTokens,
    supported,
    disabledReason,
    reviewDisabledReason,
    continuing,
    onContinue,
  };
}

/**
 * How full the thread's context window is, beside the send button: amber from 80%, red from
 * 90%. The menu opens a fresh session and lets the host review project context before archiving.
 * Hidden when the provider reports no context limit.
 */
export function ContextRing(props: {
  readonly continuation: ReturnType<typeof useContextWindowContinue>;
}) {
  const gt = useGT();
  const dangerColor = useResolveClassNames("bg-danger-foreground").backgroundColor;
  const warningColor = useResolveClassNames("bg-warning-foreground").backgroundColor;
  const mutedColor = useResolveClassNames("bg-foreground-muted").backgroundColor;
  const trackColor = useResolveClassNames("bg-border").backgroundColor;
  const {
    used,
    usedTokens,
    maxTokens,
    supported,
    disabledReason,
    reviewDisabledReason,
    continuing,
    onContinue,
  } = props.continuation;

  if (used === null || maxTokens === null) return null;
  if (used < 70 && !continuing) return null;
  const tone = contextMeterTone(used);
  const color = String(
    (tone === "error" ? dangerColor : tone === "warning" ? warningColor : mutedColor) ?? "gray",
  );

  const label = gt("Context: {used}% used", { used });
  const ring = (
    <View
      accessible
      accessibilityRole={supported ? "button" : "text"}
      accessibilityLabel={label}
      className="h-7 min-w-7 flex-row items-center justify-center gap-0.5 px-1"
    >
      {continuing ? (
        <AppActivityIndicator size="small" />
      ) : (
        <Ring percent={used} color={color} track={String(trackColor ?? "lightgray")} />
      )}
      {tone !== null && !continuing ? (
        <Text
          className={
            tone === "error"
              ? "font-t3-medium text-2xs tabular-nums text-danger-foreground"
              : "font-t3-medium text-2xs tabular-nums text-warning-foreground"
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
        used: usedTokens.toLocaleString(),
        max: maxTokens.toLocaleString(),
      })}
      actions={[
        {
          id: "continue-in-new-thread",
          title: continuing ? gt("Continuing…") : gt("Continue in new thread"),
          subtitle: reviewDisabledReason ?? gt("Reviews context before archiving"),
          image: "plus.bubble",
          attributes: { disabled: reviewDisabledReason !== null || continuing },
        },
        {
          id: "continue-keep-open",
          title: gt("Continue & keep open"),
          ...(disabledReason === null ? {} : { subtitle: disabledReason }),
          image: "arrow.triangle.branch",
          attributes: { disabled: disabledReason !== null || continuing },
        },
      ]}
      onPressAction={({ nativeEvent }) => {
        if (nativeEvent.event === "continue-in-new-thread") void onContinue();
        else if (nativeEvent.event === "continue-keep-open") void onContinue("keep");
      }}
    >
      {ring}
    </Menu>
  );
}
