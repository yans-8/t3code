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
import { useMediaQuery } from "../../hooks/useMediaQuery";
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
import { ThreadCycle } from "../chat/useThreadCycle";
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

export function SessionModeView(props: {
  readonly coordinatorRef: ScopedThreadRef;
  readonly pane: string | undefined;
  readonly onSelectPane: (pane: string | undefined) => void;
}) {
  const { coordinatorRef, pane } = props;
  const gt = useGT();
  const router = useRouter();
  const { touch, phone } = useTouchLayout();
  const verticalTabs = useMediaQuery("md");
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
  const requestedSessionLane = sessionLanes.find((lane) => lane.key === pane);
  const lanes =
    source === "session"
      ? sessionLanes
      : requestedSessionLane && !needsYouLanes.some((lane) => lane.key === pane)
        ? [...needsYouLanes, requestedSessionLane]
        : needsYouLanes;
  const tabListRef = useRef<HTMLDivElement>(null);
  const tabId = useId();
  const activePane =
    pane !== undefined && (pane === coordinatorKey || lanes.some((lane) => lane.key === pane))
      ? pane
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
  const selectTab = (index: number, focus = false) => {
    const tab = tabs[index];
    if (!tab) return;
    props.onSelectPane(tab.key === PLATE_TAB ? undefined : tab.key);
    if (focus) tabListRef.current?.querySelectorAll<HTMLElement>('[role="tab"]')[index]?.focus();
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reveals the active tab in the navigation, including notification deep links
  useLayoutEffect(() => {
    tabListRef.current?.querySelectorAll('[role="tab"]')[activeTabIndex]?.scrollIntoView({
      block: "nearest",
      inline: verticalTabs ? "start" : "nearest",
    });
  }, [activeTabIndex, tabListRef, verticalTabs]);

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
          props.onSelectPane(undefined);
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
          key={`${source}:${pane ?? ""}`}
          initialLaneKey={pane}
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

  const tabButtons = tabs.map((tab, index) => (
    <SharedTooltipTrigger
      key={tab.key}
      label={tab.status === null ? tab.title : `${tab.title} · ${tab.status}`}
      side={verticalTabs ? "right" : "bottom"}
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
            const rtl = !verticalTabs && getComputedStyle(event.currentTarget).direction === "rtl";
            const forward = verticalTabs ? "ArrowDown" : rtl ? "ArrowLeft" : "ArrowRight";
            const backward = verticalTabs ? "ArrowUp" : rtl ? "ArrowRight" : "ArrowLeft";
            const next =
              event.key === "Home"
                ? 0
                : event.key === "End"
                  ? tabs.length - 1
                  : event.key === forward
                    ? (index + 1) % tabs.length
                    : event.key === backward
                      ? (index + tabs.length - 1) % tabs.length
                      : null;
            if (next === null) return;
            event.preventDefault();
            selectTab(next, true);
          }}
          className={cn(
            "flex min-h-9 shrink-0 cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-start text-xs text-muted-foreground hover:bg-muted/60 hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring max-md:max-w-60 md:w-full",
            tab.key === activePane && "bg-accent font-semibold text-accent-foreground",
            touch && "min-h-11",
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
      <span className="min-w-0 max-md:truncate md:line-clamp-2">{tab.title}</span>
    </SharedTooltipTrigger>
  ));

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
      <ThreadCycle
        rows={tabs}
        currentKey={activePane}
        showOverlay={false}
        onSelect={(key) =>
          selectTab(
            tabs.findIndex((tab) => tab.key === key),
            true,
          )
        }
      />
      <div className="flex min-h-0 min-w-0 flex-1 flex-col md:flex-row">
        <div
          ref={tabListRef}
          role="tablist"
          aria-label={gt("Session lanes")}
          aria-orientation={verticalTabs ? "vertical" : "horizontal"}
          className="flex min-w-0 shrink-0 gap-1 overflow-x-auto border-b px-2 py-1.5 md:w-48 md:flex-col md:overflow-hidden md:border-e md:border-b-0 lg:w-60"
        >
          <div className="flex shrink-0 gap-1 md:flex-col md:border-b md:pb-1.5">
            {tabButtons.slice(0, 2)}
          </div>
          <div className="flex gap-1 md:min-h-0 md:flex-col md:overflow-y-auto">
            {tabButtons.slice(2)}
          </div>
        </div>
        <div
          id={`${tabId}-panel`}
          aria-labelledby={`${tabId}-${activeTabIndex}`}
          role="tabpanel"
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
            />
          )}
        </div>
      </div>
    </SidebarInset>
  );
}
