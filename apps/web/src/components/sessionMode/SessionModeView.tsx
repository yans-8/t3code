import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  SESSION_COORDINATOR_TAG,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { useRouter } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import { ChevronDownIcon, InfoIcon, LogOutIcon } from "lucide-react";
import { Fragment, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";

import { isElectron } from "~/env";
import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";
import { updateClientSettings, useClientSettings } from "../../hooks/useSettings";
import { useThreadActions } from "../../hooks/useThreadActions";
import { m } from "../../i18n/messages";
import { readThreadShell, useQuietThreadShell, useQuietThreadShells } from "../../state/entities";
import { useEnvironmentScope } from "../../state/session";
import { useEnvironmentShellHasSnapshot } from "../../state/shell";
import { threadEnvironment } from "../../state/threads";
import {
  threadTriagePermitted,
  useOrchestrationCommand,
} from "../../state/use-orchestration-command";
import { useTouchLayout } from "../../touch/touchLayout";
import { useNeedsYouQueue } from "../nextNeedsYou";
import { resolveNeedsYouReason } from "../Sidebar.logic";
import { useThreadCycle } from "../chat/useThreadCycle";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { Button } from "../ui/button";
import { useSidebar } from "../ui/sidebar";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../ui/empty";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { SidebarInset } from "../ui/sidebar";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { SessionCoordinator, SessionLane } from "./SessionLane";
import { SessionResizeHandle } from "./SessionResizeHandle";
import { SessionLanePager, SessionPlateSheet, useVerticalPull } from "./SessionLanePager";
import {
  closedLaneUndo,
  laneSlotCount,
  lanesThatLeft,
  listSessionLaneThreads,
  splitLanes,
} from "./sessionMode.logic";
import { exitSessionMode } from "./sessionModeNavigation";

interface Lane {
  readonly key: string;
  readonly ref: ScopedThreadRef;
  readonly title: string;
}

/**
 * Session mode: the coordinator thread with its plate on the left, and one lane per item it
 * opened to the right. Lanes that do not fit wait as tabs. On an iPad two lanes share the row;
 * on a phone the lanes page one per screen and the plate comes down over them as a sheet.
 */
export function SessionModeView(props: { readonly coordinatorRef: ScopedThreadRef }) {
  const { coordinatorRef } = props;
  const gt = useGT();
  const router = useRouter();
  const { touch, phone, tablet } = useTouchLayout();
  const source = useClientSettings((settings) => settings.sessionLaneSource);
  const coordinatorKey = scopedThreadKey(coordinatorRef);
  const coordinator = useQuietThreadShell(coordinatorRef);
  const canTagCoordinator = useEnvironmentScope(
    coordinatorRef.environmentId,
    AuthOrchestrationOperateScope,
  );
  const coordinatorNeedsTag =
    coordinator !== null && !coordinator.source.tags?.includes(SESSION_COORDINATOR_TAG);
  const setThreadTag = useOrchestrationCommand(threadEnvironment.setTag, { reportFailure: false });
  const recordSessionVisit = useEffectEvent(() => {
    void setThreadTag({
      environmentId: coordinatorRef.environmentId,
      input: {
        threadId: coordinatorRef.threadId,
        tag: SESSION_COORDINATOR_TAG,
        tagged: true,
      },
    });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- records a session visit once its host thread and write scope are available
  useEffect(() => {
    if (canTagCoordinator && coordinatorNeedsTag) recordSessionVisit();
  }, [canTagCoordinator, coordinatorNeedsTag]);
  const snapshotLoaded = useEnvironmentShellHasSnapshot(coordinatorRef.environmentId);
  const shells = useQuietThreadShells();
  const needsYouQueue = useNeedsYouQueue();
  const attentionByKey = new Map(needsYouQueue.map((entry) => [entry.key, entry.kind]));
  const sessionLanes: ReadonlyArray<Lane> = listSessionLaneThreads(shells, coordinatorRef).map(
    (thread) => {
      const ref = scopeThreadRef(thread.environmentId, thread.id);
      return { key: scopedThreadKey(ref), ref, title: thread.title };
    },
  );
  const needsYouLanes: ReadonlyArray<Omit<Lane, "title">> = needsYouQueue.filter(
    (entry) => entry.key !== coordinatorKey,
  );
  const lanes = source === "session" ? sessionLanes : needsYouLanes;
  const [hiddenKeys, setHiddenKeys] = useState<ReadonlySet<string>>(() => new Set());
  const paneRef = useRef<HTMLDivElement>(null);
  const [focusRequest, setFocusRequest] = useState<ScopedThreadRef | null>(null);
  const [activePane, setActivePane] = useState(coordinatorKey);
  const sessionLayoutKey = `t3.session-layout:${coordinatorKey}`;
  const availableLanes = lanes.filter((lane) => !hiddenKeys.has(lane.key));
  const hiddenLanes = lanes.filter((lane) => hiddenKeys.has(lane.key));

  // Give session lanes the available width, restoring the sidebar on exit.
  const { open: sidebarOpen, setOpen } = useSidebar();
  const setSidebarOpen = useEffectEvent((open: boolean) => setOpen(open));
  const sidebarWasOpen = useEffectEvent(() => sidebarOpen);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hides the app sidebar for session lanes and restores it on exit
  useEffect(() => {
    if (phone) return;
    const wasOpen = sidebarWasOpen();
    if (wasOpen) setSidebarOpen(false);
    return () => {
      if (wasOpen) setSidebarOpen(true);
    };
  }, [phone]);
  const [areaNode, setAreaNode] = useState<HTMLDivElement | null>(null);
  const [areaWidth, setAreaWidth] = useState<number | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- measures the lane area, whose width decides how many lanes fit side by side
  useEffect(() => {
    if (areaNode === null) return;
    return observeResize(areaNode, (entries) => {
      const width = entries.at(-1)?.contentRect.width;
      if (width !== undefined) setAreaWidth(width);
    });
  }, [areaNode]);
  const laneSlots = laneSlotCount(lanes.length, areaWidth, tablet ? "tablet" : "desktop");
  const [promotedKey, setPromotedKey] = useState<string | null>(null);
  const { visible, waiting } = splitLanes(availableLanes, laneSlots, promotedKey);
  const waitingLanes = [...waiting, ...hiddenLanes];
  const showLane = (key: string, ref: ScopedThreadRef) => {
    setHiddenKeys((current) => {
      if (!current.has(key)) return current;
      const next = new Set(current);
      next.delete(key);
      return next;
    });
    if (key !== coordinatorKey) setPromotedKey(key);
    setActivePane(key);
    setFocusRequest(ref);
  };
  const switcher = useThreadCycle({
    enabled: !phone,
    currentKey: activePane,
    rows: [
      { key: coordinatorKey, title: coordinator?.title ?? gt("Coordinator") },
      ...lanes.map((lane) => ({
        key: lane.key,
        title: readThreadShell(lane.ref)?.title ?? gt("Lane"),
      })),
    ],
    onSelect: (key) => {
      const ref =
        key === coordinatorKey ? coordinatorRef : lanes.find((lane) => lane.key === key)?.ref;
      if (ref) showLane(key, ref);
    },
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- focuses the composer only after its pane has mounted
  useLayoutEffect(() => {
    if (focusRequest === null) return;
    const pane = paneRef.current?.querySelector<HTMLElement>(
      `[data-session-pane="${CSS.escape(scopedThreadKey(focusRequest))}"]`,
    );
    if (pane === undefined || pane === null) return;
    const editor = pane.querySelector<HTMLElement>('[data-testid="composer-editor"]');
    (editor ?? pane).focus({ preventScroll: true });
  }, [focusRequest]);

  const { unsettleThread, unarchiveThread } = useThreadActions();
  const settleThread = useOrchestrationCommand(
    threadEnvironment.settle,
    { reportFailure: false },
    threadTriagePermitted,
  );
  const reportFailure = (title: string, result: Parameters<typeof squashAtomCommandFailure>[0]) => {
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title,
        description:
          thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt("An error occurred."),
      }),
    );
  };
  const closeLane = async (ref: ScopedThreadRef) => {
    const result = await settleThread({
      environmentId: ref.environmentId,
      input: { threadId: ref.threadId },
    });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      reportFailure(gt("Could not close the lane"), result);
    }
  };

  const announceClosed = useEffectEvent((lane: Lane) => {
    const undo = closedLaneUndo(readThreadShell(lane.ref));
    toastManager.add({
      type: "info",
      title: gt("Closed {title}", { title: lane.title }),
      timeout: 5_000,
      ...(undo === null
        ? {}
        : {
            actionProps: {
              children: gt("Undo"),
              onClick: () => {
                void (async () => {
                  const result =
                    undo === "unsettle"
                      ? await unsettleThread(lane.ref)
                      : await unarchiveThread(lane.ref);
                  if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
                    reportFailure(gt("Could not reopen the lane"), result);
                  }
                })();
              },
            },
          }),
    });
  });
  const previousLanes = useRef<ReadonlyArray<Lane> | null>(null);
  const announceLanesThatLeft = useEffectEvent((next: ReadonlyArray<Lane> | null) => {
    const previous = previousLanes.current;
    previousLanes.current = next;
    if (previous === null || next === null) return;
    for (const lane of lanesThatLeft(previous, next)) announceClosed(lane);
  });
  const trackedLanes = source === "session" && snapshotLoaded ? sessionLanes : null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the user when a lane of this session closes, through the toast manager, which lives outside React
  useEffect(() => announceLanesThatLeft(trackedLanes), [trackedLanes]);

  const [plateOpen, setPlateOpen] = useState(false);
  const platePull = useVerticalPull("down", false, () => setPlateOpen(true));

  const laneCostLabel = gt(
    "Items still on the plate cost nothing. Each open lane is one agent session: one opening turn that reads the item's prepared work, plus one turn per reply.",
  );
  const sourceToggle = (
    <ToggleGroup
      aria-label={gt("Lanes")}
      className="shrink-0"
      size={touch ? "lg" : undefined}
      value={[source]}
      onValueChange={(next) => {
        const value = next[0];
        if (value === "session" || value === "needs-you") {
          setPromotedKey(null);
          void updateClientSettings({ sessionLaneSource: value });
        }
      }}
    >
      <Toggle value="session">
        <T>This session</T>
      </Toggle>
      <Toggle value="needs-you">
        <T>Everything that needs me</T>
      </Toggle>
    </ToggleGroup>
  );
  const coordinatorPane = (className: string) =>
    coordinator === null && snapshotLoaded ? (
      <p className={cn("p-3 text-xs text-muted-foreground", className)}>
        <T>This thread is no longer there.</T>
      </p>
    ) : (
      <SessionCoordinator
        threadRef={coordinatorRef}
        className={className}
        active={activePane === coordinatorKey}
        resizeStorageKey={`${sessionLayoutKey}:plate`}
      />
    );
  const noLanes = (
    <Empty className="min-h-0 flex-1 justify-center-safe">
      <EmptyHeader>
        {source === "session" ? (
          <>
            <EmptyTitle>{gt("No lanes open")}</EmptyTitle>
            <EmptyDescription>
              {phone
                ? gt('Open the plate and ask the coordinator to open items, for example "do 3, 5".')
                : gt('Ask the coordinator to open items, for example "do 3, 5".')}
            </EmptyDescription>
          </>
        ) : (
          <EmptyTitle>{gt("Nothing needs you")}</EmptyTitle>
        )}
      </EmptyHeader>
    </Empty>
  );
  const exitSession = () => void exitSessionMode(router, coordinatorRef);

  if (phone) {
    return (
      <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
        {/* Pulling the top bar or the pager down brings the plate down. */}
        <WorkspacePageHeader
          electron={isElectron}
          className="touch-none gap-1 border-b"
          {...platePull.handlers}
        >
          <h1 className="min-w-0 flex-1 truncate text-sm font-medium">
            <T>Session</T>
          </h1>
          <Button
            className="shrink-0"
            variant="outline"
            size="sm-touch"
            aria-expanded={plateOpen}
            onClick={() => setPlateOpen(true)}
          >
            <T>Plate</T>
            <ChevronDownIcon />
          </Button>
          <Button
            className="shrink-0"
            variant="ghost"
            size="icon-xl"
            aria-label={gt("Exit session mode")}
            onClick={exitSession}
          >
            <LogOutIcon />
          </Button>
        </WorkspacePageHeader>
        <SessionLanePager
          key={source}
          lanes={lanes}
          onDone={(ref) => void closeLane(ref)}
          empty={noLanes}
          pullHandlers={platePull.handlers}
        />
        <SessionPlateSheet
          open={plateOpen}
          onOpenChange={setPlateOpen}
          toolbar={
            <div className="flex shrink-0 items-center gap-2 overflow-x-auto border-b px-3 py-1.5">
              {sourceToggle}
            </div>
          }
        >
          {coordinatorPane("min-h-0 flex-1")}
        </SessionPlateSheet>
      </SidebarInset>
    );
  }

  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <WorkspacePageHeader electron={isElectron} className="border-b">
        <h1 className="shrink-0 text-sm font-medium">
          <T>Session</T>
        </h1>
        {coordinator ? (
          <span className="min-w-0 truncate text-xs text-muted-foreground">
            {coordinator.title}
          </span>
        ) : null}
        {sourceToggle}
        <SharedTooltipTrigger
          render={
            <Button variant="ghost" size="icon-xs" aria-label={laneCostLabel}>
              <InfoIcon />
            </Button>
          }
          label={laneCostLabel}
          side="bottom"
        />
        {waitingLanes.length > 0 ? (
          <span className="shrink-0 text-xs text-muted-foreground">
            {gt("{count} hidden", { count: waitingLanes.length })}
          </span>
        ) : null}
        <Button
          className={cn("ms-auto shrink-0", touch && "sm:h-11")}
          variant="outline"
          size={touch ? "sm-touch" : "xs"}
          onClick={exitSession}
        >
          <LogOutIcon />
          <T>Exit session mode</T>
        </Button>
      </WorkspacePageHeader>
      {switcher}
      <div
        ref={paneRef}
        className="flex min-h-0 min-w-0 flex-1"
        onFocusCapture={(event) => {
          const id = (event.target as HTMLElement).closest<HTMLElement>("[data-session-pane]")
            ?.dataset.sessionPane;
          if (id === undefined) return;
          setActivePane(id);
        }}
      >
        {/* An iPad gives the plate a little less, so two lanes fit beside it in portrait. */}
        <div className={cn("flex min-h-0 min-w-0 shrink-0", tablet ? "w-[340px]" : "w-[360px]")}>
          {coordinatorPane("min-w-0 flex-1")}
        </div>
        <SessionResizeHandle
          label={gt("Resize coordinator panel")}
          minBefore={260}
          minAfter={300}
          storageKey={`${sessionLayoutKey}:coordinator`}
        />
        <div ref={setAreaNode} className="flex min-h-0 min-w-0 flex-1">
          {visible.length === 0
            ? noLanes
            : visible.map((lane, index) => (
                <Fragment key={lane.key}>
                  {index > 0 ? (
                    <SessionResizeHandle
                      label={gt("Resize lanes")}
                      minBefore={260}
                      minAfter={260}
                      storageKey={`${sessionLayoutKey}:lane:${index}`}
                    />
                  ) : null}
                  <SessionLane
                    threadRef={lane.ref}
                    onDone={() => void closeLane(lane.ref)}
                    onHide={() => {
                      setHiddenKeys((current) => new Set([...current, lane.key]));
                      showLane(coordinatorKey, coordinatorRef);
                    }}
                    active={activePane === lane.key}
                    resizeStorageKey={`${sessionLayoutKey}:item:${lane.key}`}
                    className="min-w-0 flex-1 basis-0"
                  />
                </Fragment>
              ))}
          {waitingLanes.length > 0 ? (
            <nav
              aria-label={gt("Waiting lanes")}
              className={cn(
                "flex shrink-0 flex-col gap-1 overflow-y-auto border-s py-1",
                touch ? "w-11" : "w-8",
              )}
            >
              {waitingLanes.map((lane) => (
                <WaitingLaneTab
                  key={lane.key}
                  threadRef={lane.ref}
                  touch={touch}
                  attention={attentionByKey.get(lane.key)}
                  onSelect={() => showLane(lane.key, lane.ref)}
                />
              ))}
            </nav>
          ) : null}
        </div>
      </div>
    </SidebarInset>
  );
}

function WaitingLaneTab(props: {
  readonly threadRef: ScopedThreadRef;
  readonly touch: boolean;
  readonly attention: string | undefined;
  readonly onSelect: () => void;
}) {
  const gt = useGT();
  const shell = useQuietThreadShell(props.threadRef);
  const title = shell?.title ?? gt("Loading the thread…");
  const messages = useMessages();
  const reason = shell === null ? null : resolveNeedsYouReason(shell);
  const reasonLabel =
    reason !== null
      ? messages(reason)
      : props.attention === "review"
        ? gt("Ready to review")
        : props.attention === "quiet"
          ? gt("No recent progress")
          : null;
  const label = reasonLabel === null ? title : `${title} · ${reasonLabel}`;
  return (
    <SharedTooltipTrigger
      render={
        <button
          type="button"
          aria-label={label}
          onClick={props.onSelect}
          className={cn(
            "flex w-full cursor-pointer flex-col items-center gap-1.5 py-2 text-muted-foreground text-xs hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring",
            // A 44pt finger target across, and tall enough to aim at.
            props.touch && "min-h-24 py-3",
          )}
        />
      }
      label={label}
      side="left"
    >
      {reasonLabel !== null ? (
        <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-primary" />
      ) : null}
      <span aria-hidden className="max-h-40 truncate [writing-mode:vertical-rl]">
        {title}
      </span>
    </SharedTooltipTrigger>
  );
}
