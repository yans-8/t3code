import { contextRingPresentation } from "./contextRingPresentation";
import { useAtomValue } from "@effect/atom-react";
import { Atom } from "effect/reactivity";
import { withContinuationShell } from "./continuationNavigation";
import { lanePosition, saveLanePosition } from "../../personal/session/sessionReadingPosition";
import { useNavigation } from "@react-navigation/native";
import { appAtomRegistry } from "../../../state/atom-registry";
import { environmentThreadShells } from "../../../state/threads";
import { useSelectWorkspaceTab } from "../../layout/workspace/useSelectWorkspaceTab";
import { useWorkspaceTabs } from "../../layout/workspace/WorkspaceTabsContext";
import { sessionCoordinatorAtom, setSessionCoordinator } from "../../personal/session/sessionState";
import { readJob, saveContinuationContext } from "./continuationContext";
import { contextUsedPercent } from "@t3tools/client-runtime/personal/context-meter";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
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
import { createContext, useLayoutEffect, useRef } from "react";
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
  useQuietThreadStructure,
  useQuietThreadVisibleTurnItems,
} from "../../../state/use-thread-detail";
import { useSelectWorkspaceDetail } from "../../layout/workspace/useSelectWorkspaceDetail";
import { readDeviceMark, writeDeviceMark } from "./deviceMarks";
import { waitForThreadShell } from "../threadForkNavigation";

const continuingAtom = Atom.family((_source: string) => Atom.make(false));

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
  readonly inSession?: boolean;
}) {
  const gt = useGT();
  const messages = useMessages();
  const source = scopeThreadRef(input.environmentId, input.shell.id);
  // The structure holds through streamed text; token usage and runs still update it.
  const projection = useQuietThreadStructure(source);
  const items = useQuietThreadVisibleTurnItems(source);
  const continueInNewThread = useAtomCommand(threadEnvironment.continueInNewThread, {
    label: "continue in new thread",
    reportFailure: false,
  });
  const continueWithContext = useAtomCommand(threadEnvironment.continueWithContextReview, {
    reportFailure: false,
  });
  const canReviewContext = useEnvironmentScope(input.environmentId, AuthFilesystemWriteScope);
  const selectDetail = useSelectWorkspaceDetail();
  const busyAtom = continuingAtom(scopedThreadKey(source));
  const continuing = useAtomValue(busyAtom);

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
    input.shell.archivedAt === null &&
    input.shell.deletedAt === null &&
    isListedThreadLineage(input.shell.lineage) &&
    input.serverConfig?.environment.capabilities.threadFreshSessionFork === true;
  const sourceRun = serverProjection === null ? null : latestForkableRun(serverProjection.runs);
  const disabledReason = !input.canOperate
    ? gt`This connection cannot change threads.`
    : !input.atStoppingPoint
      ? gt`Available once the thread finishes its current work.`
      : sourceRun === null
        ? gt`Available after the first run finishes.`
        : null;

  const reviewDisabledReason =
    disabledReason ?? (canReviewContext ? null : gt`This connection cannot save project context.`);

  const retryMark =
    "t3code:continuation-context:" +
    JSON.stringify([input.environmentId, input.shell.id, sourceRun?.id]);
  const navigation = useNavigation();
  const selectTab = useSelectWorkspaceTab();
  const tabs = useWorkspaceTabs();
  const origin = useRef<AbortController | null>(null);
  const originKey = JSON.stringify([
    input.environmentId,
    input.shell.id,
    tabs?.state.selectedTab,
    tabs?.settingsOpen,
  ]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancel pending external navigation when the originating pane changes or unmounts
  useLayoutEffect(() => {
    const scope = new AbortController();
    origin.current = scope;
    return () => scope.abort(originKey);
  }, [originKey]);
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
        errorDisplayMessage(squashAtomCommandFailure(result), messages) ?? gt`An error occurred.`,
      );
    }
  };

  const runContinuation = async (action: () => Promise<void>) => {
    if (appAtomRegistry.get(busyAtom)) return;
    const release = appAtomRegistry.mount(busyAtom);
    appAtomRegistry.set(busyAtom, true);
    const failure = await action().then(
      () => null,
      (error: unknown) => ({ error }),
    );
    appAtomRegistry.set(busyAtom, false);
    release();
    if (failure) {
      Dialog.alert(
        gt`Could not continue in a new thread`,
        errorDisplayMessage(failure.error, messages) ?? gt`An error occurred.`,
      );
    }
  };

  const onContinue = async (mode: "review" | "keep" = "review") => {
    if (
      !supported ||
      sourceRun === null ||
      (mode === "review" ? reviewDisabledReason : disabledReason) !== null
    )
      return;
    void Haptics.selectionAsync();
    const previous = mode === "review" ? readDeviceMark(retryMark) : null;
    const retry = typeof previous === "string" && previous.length > 0;
    const target = scopeThreadRef(input.environmentId, ThreadId.make(retry ? previous : uuidv4()));
    const coordinator = appAtomRegistry.get(sessionCoordinatorAtom);
    const isCoordinator =
      coordinator?.environmentId === source.environmentId &&
      coordinator.threadId === source.threadId;
    const session =
      input.inSession || isCoordinator || input.shell.source.tags?.includes("session-coordinator");
    const signal = origin.current?.signal;
    let left = false;
    const activeRoute = () => {
      const state = navigation.getState();
      return state?.routes[state.index];
    };
    const requestingRoute = activeRoute();
    const visible = () => {
      if (left || !navigation.isFocused()) return false;
      if (signal && signal.aborted) return false;
      const current = activeRoute();
      if (!current || !requestingRoute) return false;
      if (current.key !== requestingRoute.key || current.params !== requestingRoute.params)
        return false;
      if (!input.inSession) return true;
      if (!tabs || !tabs.isTabActive("session")) return false;
      const selectedCoordinator = appAtomRegistry.get(sessionCoordinatorAtom);
      return (
        selectedCoordinator?.threadId === source.threadId &&
        selectedCoordinator.environmentId === source.environmentId
      );
    };
    let waitingForContext = mode === "review";
    const open = () => {
      if (session) {
        for (const lane of ["session", "needs-you"] as const) {
          saveLanePosition(
            scopedThreadKey(target),
            lane,
            lanePosition(scopedThreadKey(source), lane),
          );
        }
        setSessionCoordinator(target);
        selectTab("session");
      } else {
        selectDetail({ name: "Thread", params: target });
      }
    };
    await runContinuation(async () => {
      const onBlur = navigation.addListener("blur", () => {
        left = true;
      });
      const atom = environmentThreadShells.threadShellAtom(target);
      await withContinuationShell({
        watch: (ready) =>
          appAtomRegistry.subscribe(atom, (shell) => {
            if (shell) ready();
          }),
        present: () => appAtomRegistry.get(atom) !== null,
        wait: () => waitForThreadShell(target),
        stillAtOrigin: visible,
        onReady: () => {
          if (waitingForContext) writeDeviceMark(retryMark, target.threadId);
        },
        open,
        missing: () =>
          Dialog.alert(
            gt`The new thread did not reach this client`,
            gt`Reconnect and open it from the thread list.`,
          ),
        run: async () => {
          if (mode === "review") {
            const existing = readJob(input.environmentId, target.threadId);
            if (!(retry && existing?.review)) {
              return await saveContinuationContext(
                input.environmentId,
                existing ?? {
                  projectId: input.shell.projectId,
                  source: input.shell.id,
                  target: target.threadId,
                  sourceMark: retryMark,
                },
                async () => {
                  const result = await continueWithContext({
                    environmentId: input.environmentId,
                    input: {
                      threadId: input.shell.id,
                      targetThreadId: target.threadId,
                      commandId: CommandId.make(uuidv4()),
                      reviewProjectDestinations: true,
                      ...(retry && { retryContextOnly: true }),
                    },
                  });
                  if (result._tag !== "Success") {
                    if (!appAtomRegistry.get(atom) && visible())
                      reportFailure(result, gt`Could not continue in a new thread`);
                    throw squashAtomCommandFailure(result);
                  }
                  waitingForContext = false;
                  return result.value;
                },
                (error) =>
                  errorDisplayMessage(error, messages) ?? gt`Could not save project context.`,
              );
            }
          } else {
            const result = await continueInNewThread({
              environmentId: input.environmentId,
              input: {
                sourceThreadId: input.shell.id,
                targetThreadId: target.threadId,
                runId: sourceRun.id,
                creationSource: "mobile",
              },
            });
            if (result._tag !== "Success") {
              if (visible()) reportFailure(result, gt`Could not continue in a new thread`);
              return false;
            }
          }
          return true;
        },
      }).finally(onBlur);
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
export const ContinuationContext = createContext<ReturnType<
  typeof useContextWindowContinue
> | null>(null);

export function ContextRing(props: {
  readonly continuation: ReturnType<typeof useContextWindowContinue>;
  readonly suggestionThresholdPercent?: number;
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
  const {
    visible,
    suggest: shouldContinue,
    tone,
  } = contextRingPresentation({
    used,
    continuing,
    supported,
    canReview: reviewDisabledReason === null,
    stoppingPoint: disabledReason === null,
    suggestionThresholdPercent: props.suggestionThresholdPercent ?? 0,
  });
  if (!visible) return null;
  const color = String(
    (tone === "error" ? dangerColor : tone === "warning" ? warningColor : mutedColor) ?? "gray",
  );

  const label = shouldContinue
    ? gt`${{ used }}% context · Continue in new thread`
    : gt`Context: ${{ used }}% used`;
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
          {gt({ context: "context window percent used, compact" })`${{ used }}%`}
        </Text>
      ) : null}
    </View>
  );
  if (!supported) return ring;
  return (
    <Menu
      accessibilityLabel={label}
      title={gt`${{ used: usedTokens.toLocaleString() }} of ${{ max: maxTokens.toLocaleString() }} tokens`}
      actions={[
        {
          id: "continue-in-new-thread",
          title: continuing ? gt`Continuing…` : gt`Continue in new thread`,
          subtitle: reviewDisabledReason ?? gt`Reviews context before archiving`,
          image: "plus.bubble",
          attributes: { disabled: reviewDisabledReason !== null || continuing },
        },
        {
          id: "continue-keep-open",
          title: gt`Continue & keep open`,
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
