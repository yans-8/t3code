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
import { useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState } from "react";

import { isElectron } from "~/env";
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
import { resolveNeedsYouReason, resolveSidebarThreadStatus } from "../Sidebar.logic";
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
import { SessionLanePager, SessionPlateSheet, useVerticalPull } from "./SessionLanePager";
import { closedLaneUndo, lanesThatLeft, listSessionLaneThreads } from "./sessionMode.logic";
import { exitSessionMode } from "./sessionModeNavigation";

interface Lane {
  readonly key: string;
  readonly ref: ScopedThreadRef;
  readonly title: string;
}

const PLATE_TAB = "plate";

export function SessionModeView(props: { readonly coordinatorRef: ScopedThreadRef }) {
  const { coordinatorRef } = props;
  const gt = useGT();
  const router = useRouter();
  const { touch, phone } = useTouchLayout();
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
  const paneRef = useRef<HTMLDivElement>(null);
  const tabListRef = useRef<HTMLDivElement>(null);
  const tabId = useId();
  const [focusRequest, setFocusRequest] = useState<ScopedThreadRef | null>(null);
  const [selectedPane, setSelectedPane] = useState(PLATE_TAB);
  const activePane =
    selectedPane === coordinatorKey || lanes.some((lane) => lane.key === selectedPane)
      ? selectedPane
      : PLATE_TAB;
  const activeLane = lanes.find((lane) => lane.key === activePane);
  const sessionLayoutKey = `t3.session-layout:${coordinatorKey}`;
  const messages = useMessages();
  const laneTabs = lanes.map((lane) => {
    const shell = readThreadShell(lane.ref);
    const reason = shell === null ? null : resolveNeedsYouReason(shell);
    const attention = attentionByKey.get(lane.key);
    const status = shell === null ? null : resolveSidebarThreadStatus(shell);
    return {
      key: lane.key,
      title: shell?.title ?? gt("Lane"),
      status:
        reason !== null
          ? messages(reason)
          : attention === "review"
            ? gt("Ready to review")
            : attention === "quiet"
              ? gt("No recent progress")
              : status === "working" || status === "preparing"
                ? gt("Working")
                : status === "waiting"
                  ? gt("Waiting")
                  : status === "failed"
                    ? gt("Failed")
                    : null,
      attention: attention !== undefined || reason !== null,
    };
  });
  const tabs = [
    { key: coordinatorKey, title: gt("General"), status: null, attention: false },
    { key: PLATE_TAB, title: gt("Plate"), status: null, attention: false },
    ...laneTabs,
  ];
  const activeTabIndex = tabs.findIndex((tab) => tab.key === activePane);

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
  const showLane = (key: string, ref: ScopedThreadRef) => {
    setSelectedPane(key);
    setFocusRequest(ref);
  };
  const selectTab = (index: number, focus = false) => {
    const tab = tabs[index];
    if (!tab) return;
    setSelectedPane(tab.key);
    if (focus) tabListRef.current?.querySelectorAll<HTMLElement>('[role="tab"]')[index]?.focus();
  };
  const switcher = useThreadCycle({
    enabled: !phone,
    currentKey: activePane,
    rows: [{ key: coordinatorKey, title: gt("General") }, ...laneTabs],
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
          setSelectedPane(PLATE_TAB);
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
        ref={tabListRef}
        role="tablist"
        aria-label={gt("Session lanes")}
        className="flex min-w-0 shrink-0 items-stretch overflow-x-auto border-b px-2"
      >
        {tabs.map((tab, index) => (
          <SharedTooltipTrigger
            key={tab.key}
            label={tab.status === null ? tab.title : `${tab.title} · ${tab.status}`}
            side="bottom"
            render={
              <button
                type="button"
                role="tab"
                id={`${tabId}-${index}`}
                aria-selected={tab.key === activePane}
                aria-controls={`${tabId}-panel`}
                aria-label={tab.status === null ? tab.title : `${tab.title} · ${tab.status}`}
                tabIndex={tab.key === activePane ? 0 : -1}
                onClick={() => selectTab(index)}
                onKeyDown={(event) => {
                  const direction = getComputedStyle(event.currentTarget).direction;
                  const next =
                    event.key === "Home"
                      ? 0
                      : event.key === "End"
                        ? tabs.length - 1
                        : event.key === "ArrowRight" || event.key === "ArrowLeft"
                          ? (index +
                              tabs.length +
                              ((event.key === "ArrowRight") !== (direction === "rtl") ? 1 : -1)) %
                            tabs.length
                          : null;
                  if (next === null) return;
                  event.preventDefault();
                  selectTab(next, true);
                }}
                className={cn(
                  "flex h-9 max-w-60 shrink-0 cursor-pointer items-center gap-1.5 border-b-2 border-transparent px-3 text-xs text-muted-foreground hover:bg-muted/60 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring",
                  tab.key === activePane && "border-primary font-semibold text-foreground",
                  touch && "h-11",
                )}
              />
            }
          >
            {tab.status !== null ? (
              <span
                aria-hidden
                className={cn(
                  "size-1.5 shrink-0 rounded-full bg-muted-foreground",
                  tab.attention && "bg-primary",
                )}
              />
            ) : null}
            <span className="truncate">{tab.title}</span>
          </SharedTooltipTrigger>
        ))}
      </div>
      <div
        id={`${tabId}-panel`}
        aria-labelledby={`${tabId}-${activeTabIndex}`}
        role="tabpanel"
        ref={paneRef}
        className="flex min-h-0 min-w-0 flex-1"
      >
        {activeLane ? (
          <SessionLane
            key={activeLane.key}
            threadRef={activeLane.ref}
            onDone={() => void closeLane(activeLane.ref)}
            resizeStorageKey={`${sessionLayoutKey}:item:${activeLane.key}`}
            className="min-w-0 flex-1"
          />
        ) : (
          <SessionCoordinator
            key={activePane}
            threadRef={coordinatorRef}
            view={activePane === coordinatorKey ? "general" : "plate"}
            className="min-w-0 flex-1"
          >
            {activePane === PLATE_TAB && (
              <div className="mx-auto w-full max-w-4xl space-y-2 px-3 py-4">
                <h2 className="text-sm font-medium">
                  <T>Open lanes</T>
                </h2>
                {laneTabs.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    <T>No lanes open</T>
                  </p>
                ) : (
                  <ul className="divide-y rounded-md border">
                    {laneTabs.map((tab, index) => (
                      <li key={tab.key}>
                        <button
                          type="button"
                          onClick={() => selectTab(index + 2, true)}
                          className="flex w-full cursor-pointer items-baseline justify-between gap-4 px-3 py-2.5 text-start text-sm hover:bg-muted/60 focus-visible:outline-2 focus-visible:outline-ring"
                        >
                          <span className="min-w-0 font-medium">{tab.title}</span>
                          {tab.status !== null ? (
                            <span className="shrink-0 text-xs text-muted-foreground">
                              {tab.status}
                            </span>
                          ) : null}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                <Button variant="ghost" size="xs" onClick={() => selectTab(0, true)}>
                  <T>Ask in General</T>
                </Button>
              </div>
            )}
          </SessionCoordinator>
        )}
      </div>
    </SidebarInset>
  );
}
