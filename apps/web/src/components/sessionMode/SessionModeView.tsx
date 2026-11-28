import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { useRouter } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { InfoIcon, LogOutIcon } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { isElectron } from "~/env";
import { observeResize } from "~/lib/observeResize";
import { updateClientSettings, useClientSettings } from "../../hooks/useSettings";
import { useThreadActions } from "../../hooks/useThreadActions";
import { m } from "../../i18n/messages";
import { readThreadShell, useQuietThreadShell, useQuietThreadShells } from "../../state/entities";
import { useEnvironmentShellHasSnapshot } from "../../state/shell";
import { threadEnvironment } from "../../state/threads";
import {
  threadTriagePermitted,
  useOrchestrationCommand,
} from "../../state/use-orchestration-command";
import { useNeedsYouQueue } from "../nextNeedsYou";
import { resolveNeedsYouReason } from "../Sidebar.logic";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { Button } from "../ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../ui/empty";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { SidebarInset } from "../ui/sidebar";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { SessionCoordinator, SessionLane } from "./SessionLane";
import {
  closedLaneUndo,
  lanesThatLeft,
  listSessionLaneThreads,
  splitLanes,
  visibleLaneCount,
} from "./sessionMode.logic";
import { exitSessionMode } from "./sessionModeNavigation";

interface Lane {
  readonly key: string;
  readonly ref: ScopedThreadRef;
  readonly title: string;
}

/** Room the waiting-lane tabs take beside the lanes. */
const TAB_STRIP_WIDTH_PX = 32;

/**
 * Session mode: the coordinator thread with its plate on the left, and one lane per item it
 * opened to the right. Lanes that do not fit wait as tabs.
 */
export function SessionModeView(props: { readonly coordinatorRef: ScopedThreadRef }) {
  const { coordinatorRef } = props;
  const gt = useGT();
  const router = useRouter();
  const source = useClientSettings((settings) => settings.sessionLaneSource);
  const coordinatorKey = scopedThreadKey(coordinatorRef);
  const coordinator = useQuietThreadShell(coordinatorRef);
  const snapshotLoaded = useEnvironmentShellHasSnapshot(coordinatorRef.environmentId);
  const shells = useQuietThreadShells();
  const needsYouQueue = useNeedsYouQueue();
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
  const fitAll = visibleLaneCount(areaWidth);
  // The tabs show only when lanes overflow, and then take room from the lanes.
  const laneSlots =
    lanes.length > fitAll && areaWidth !== null
      ? visibleLaneCount(areaWidth - TAB_STRIP_WIDTH_PX)
      : fitAll;
  const [promotedKey, setPromotedKey] = useState<string | null>(null);
  const { visible, waiting } = splitLanes(lanes, laneSlots, promotedKey);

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

  const laneCostLabel = gt(
    "Items still on the plate cost nothing. Each open lane is one agent session: one opening turn that reads the item's prepared work, plus one turn per reply.",
  );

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
        <ToggleGroup
          aria-label={gt("Lanes")}
          className="shrink-0"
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
        <SharedTooltipTrigger
          render={
            <Button variant="ghost" size="icon-xs" aria-label={laneCostLabel}>
              <InfoIcon />
            </Button>
          }
          label={laneCostLabel}
          side="bottom"
        />
        {waiting.length > 0 ? (
          <span className="shrink-0 text-xs text-muted-foreground">
            {gt("{count} waiting", { count: waiting.length })}
          </span>
        ) : null}
        <Button
          className="ms-auto shrink-0"
          variant="outline"
          size="xs"
          onClick={() => void exitSessionMode(router, coordinatorRef)}
        >
          <LogOutIcon />
          <T>Exit session mode</T>
        </Button>
      </WorkspacePageHeader>
      <div className="flex min-h-0 min-w-0 flex-1">
        {coordinator === null && snapshotLoaded ? (
          <p className="w-[360px] shrink-0 border-e p-3 text-xs text-muted-foreground">
            <T>This thread is no longer there.</T>
          </p>
        ) : (
          <SessionCoordinator threadRef={coordinatorRef} />
        )}
        <div ref={setAreaNode} className="flex min-h-0 min-w-0 flex-1">
          {visible.length === 0 ? (
            <Empty className="min-h-0 flex-1 justify-center-safe">
              <EmptyHeader>
                {source === "session" ? (
                  <>
                    <EmptyTitle>{gt("No lanes open")}</EmptyTitle>
                    <EmptyDescription>
                      {gt('Ask the coordinator to open items, for example "do 3, 5".')}
                    </EmptyDescription>
                  </>
                ) : (
                  <EmptyTitle>{gt("Nothing needs you")}</EmptyTitle>
                )}
              </EmptyHeader>
            </Empty>
          ) : (
            visible.map((lane) => (
              <SessionLane
                key={lane.key}
                threadRef={lane.ref}
                onDone={() => void closeLane(lane.ref)}
              />
            ))
          )}
          {waiting.length > 0 ? (
            <nav
              aria-label={gt("Waiting lanes")}
              className="flex w-8 shrink-0 flex-col gap-1 overflow-y-auto border-s py-1"
            >
              {waiting.map((lane) => (
                <WaitingLaneTab
                  key={lane.key}
                  threadRef={lane.ref}
                  onSelect={() => setPromotedKey(lane.key)}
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
  readonly onSelect: () => void;
}) {
  const gt = useGT();
  const shell = useQuietThreadShell(props.threadRef);
  const title = shell?.title ?? gt("Loading the thread…");
  const needsYou = shell !== null && resolveNeedsYouReason(shell) !== null;
  return (
    <SharedTooltipTrigger
      render={
        <button
          type="button"
          aria-label={title}
          onClick={props.onSelect}
          className="flex w-full cursor-pointer flex-col items-center gap-1.5 py-2 text-muted-foreground text-xs hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
        />
      }
      label={title}
      side="left"
    >
      {needsYou ? <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-primary" /> : null}
      <span aria-hidden className="max-h-40 truncate [writing-mode:vertical-rl]">
        {title}
      </span>
    </SharedTooltipTrigger>
  );
}
