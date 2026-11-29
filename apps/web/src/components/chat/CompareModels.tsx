import { useAtomValue } from "@effect/atom-react";
import {
  parseScopedThreadKey,
  scopedThreadKey,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { threadRuntimeCanArchive } from "@t3tools/client-runtime/state/models";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { AuthOrchestrationOperateScope, type ScopedThreadRef } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import { formatDuration } from "@t3tools/shared/orchestrationTimingCopy";
import { Columns2Icon } from "lucide-react";
import { Atom } from "effect/reactivity";
import { useState } from "react";

import {
  cancelComparePick,
  compareModelLabel,
  compareSideFinished,
  compareStartedAt,
  compareTagsOf,
  composerCompareAtom,
  findComparePartner,
  IDLE_COMPOSER_COMPARE,
  resolveCompareKeep,
  startComparePick,
} from "../../compareModels";
import { useThreadActions } from "../../hooks/useThreadActions";
import { deriveProviderInstanceEntries, type ProviderInstanceEntry } from "../../providerInstances";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { useRightPanelStore } from "../../rightPanelStore";
import { readThreadShell, useQuietThreadShell } from "../../state/entities";
import { useEnvironmentProviders } from "../../state/environments";
import { useEnvironmentScope } from "../../state/session";
import { environmentThreadShells, threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { waitForAtomValue } from "../../state/waitForAtomValue";
import { buildThreadRouteParams } from "../../threadRoutes";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { toastManager } from "../ui/toast";
import type { ComposerBannerStackItem } from "./ComposerBannerStack";

const NO_PARTNER = Atom.make<EnvironmentThreadShell | null>(null).pipe(
  Atom.withLabel("compare-partner:none"),
);

// Only a tagged thread reads the thread list, so other threads never re-render for it.
const comparePartnerAtom = Atom.family((key: string) => {
  const ref = parseScopedThreadKey(key);
  return Atom.make((get): EnvironmentThreadShell | null => {
    if (ref === null) return null;
    const shell = get(environmentThreadShells.quietThreadShellAtom(ref));
    if (shell === null || compareTagsOf(shell.source.tags).length === 0) return null;
    return findComparePartner(shell, get(environmentThreadShells.quietThreadShellsAtom));
  }).pipe(Atom.withLabel(`compare-partner:${key}`));
});

/** The other thread of `ref`'s comparison while both are live. */
export function useComparePartner(ref: ScopedThreadRef | null): EnvironmentThreadShell | null {
  return useAtomValue(ref === null ? NO_PARTNER : comparePartnerAtom(scopedThreadKey(ref)));
}

const KEEP_WAIT_MS = 10_000;

function comparisonElapsed(shell: EnvironmentThreadShell, startedAt: string) {
  const run = shell.latestRun;
  if (!run?.completedAt || !run.startedAt || run.completedAt < startedAt) return null;
  const elapsed = Date.parse(run.completedAt) - Date.parse(run.startedAt);
  return Number.isFinite(elapsed) && elapsed >= 0 ? elapsed : null;
}

/**
 * Keeps `kept`'s reply: stops the other side if it still runs, archives it (its Undo brings the
 * comparison back), and shows the kept thread when the archived one was on screen.
 */
function KeepReplyButton(props: {
  readonly kept: ScopedThreadRef;
  readonly other: ScopedThreadRef;
  readonly onScreen: ScopedThreadRef;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const { archiveThread } = useThreadActions();
  const interruptTurn = useOrchestrationCommand(threadEnvironment.interruptTurn, {
    reportFailure: false,
  });
  const canOperate = useEnvironmentScope(props.kept.environmentId, AuthOrchestrationOperateScope);
  const [keeping, setKeeping] = useState(false);
  const keep = async () => {
    if (keeping) return;
    setKeeping(true);
    const plan = resolveCompareKeep(props);
    const otherShell = readThreadShell(plan.archive);
    if (otherShell !== null && !threadRuntimeCanArchive(otherShell.runtime)) {
      await interruptTurn({
        environmentId: plan.archive.environmentId,
        input: { threadId: plan.archive.threadId },
      });
      await waitForAtomValue({
        registry: appAtomRegistry,
        atom: environmentThreadShells.threadShellAtom(plan.archive),
        predicate: (shell) => shell === null || threadRuntimeCanArchive(shell.runtime),
        timeoutMs: KEEP_WAIT_MS,
      });
    }
    if (plan.navigateTo !== null) {
      await navigate({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams(plan.navigateTo),
      });
    }
    if (plan.closeTabIn !== null) {
      useRightPanelStore
        .getState()
        .closeSurface(plan.closeTabIn, `thread:${plan.archive.threadId}`);
    }
    const archived = await archiveThread(plan.archive);
    setKeeping(false);
    if (archived._tag === "Failure" && !isAtomCommandInterrupted(archived)) {
      const error = squashAtomCommandFailure(archived);
      toastManager.add({
        type: "error",
        title: gt("Could not archive the other reply"),
        ...(error instanceof Error ? { description: error.message } : {}),
      });
    }
  };
  return (
    <Button
      size="xs"
      variant="outline"
      disabled={!canOperate || keeping}
      onPointerDown={(event) => event.preventDefault()}
      onClick={() => void keep()}
    >
      <T>Keep this reply</T>
    </Button>
  );
}

/**
 * The composer's notices for comparing: the model the next message also goes to, and, while a
 * comparison of this thread is live, its other side with a way to keep this thread's reply.
 */
export function useCompareBannerItems(input: {
  /** The thread on the main screen; null outside a server thread. */
  readonly threadRef: ScopedThreadRef | null;
  readonly entries: ReadonlyArray<ProviderInstanceEntry>;
}): ReadonlyArray<ComposerBannerStackItem> {
  const gt = useGT();
  const m = useMessages();
  const { threadRef, entries } = input;
  const compareAtom = composerCompareAtom(threadRef === null ? "" : scopedThreadKey(threadRef));
  const compare = useAtomValue(compareAtom);
  const shell = useQuietThreadShell(threadRef);
  const partner = useComparePartner(threadRef);
  if (threadRef === null) return [];
  const items: ComposerBannerStackItem[] = [];
  if (partner !== null && shell !== null) {
    const partnerRef = scopeThreadRef(partner.environmentId, partner.id);
    const startedAt = compareStartedAt(shell, partner);
    const finished = compareSideFinished(shell, startedAt);
    const ownElapsed = comparisonElapsed(shell, startedAt);
    const otherElapsed = comparisonElapsed(partner, startedAt);
    const ownModel = compareModelLabel(shell.modelSelection, entries);
    const otherModel = compareModelLabel(partner.modelSelection, entries);
    items.push({
      id: "compare-live",
      variant: "default",
      icon: <Columns2Icon />,
      title: gt("{firstModel} and {secondModel}", {
        firstModel: ownModel,
        secondModel: otherModel,
      }),
      description: gt("This reply: {firstTime}. Other reply: {secondTime}.", {
        firstTime: ownElapsed === null ? gt("in progress") : formatDuration(ownElapsed, m),
        secondTime: otherElapsed === null ? gt("in progress") : formatDuration(otherElapsed, m),
      }),
      actions: (
        <>
          <Button
            size="xs"
            variant="ghost"
            onPointerDown={(event) => event.preventDefault()}
            onClick={() => useRightPanelStore.getState().openThread(threadRef, partner.id)}
          >
            <T>Show other reply</T>
          </Button>
          {finished ? (
            <KeepReplyButton kept={threadRef} other={partnerRef} onScreen={threadRef} />
          ) : null}
        </>
      ),
    });
  }
  if (compare.target !== null) {
    items.push({
      id: "compare-target",
      variant: "info",
      icon: <Columns2Icon />,
      title: gt("Comparing with {model}", { model: compare.target.label }),
      description: gt("Both agents receive the message and can work in the same project files."),
      dismissLabel: gt("Stop comparing"),
      onDismiss: () => appAtomRegistry.set(compareAtom, IDLE_COMPOSER_COMPARE),
    });
  }
  return items;
}

/** The header of the other side of a comparison, shown in the main thread's panel. */
export function ComparePaneHeader(props: {
  readonly paneRef: ScopedThreadRef;
  /** The thread on the main screen, whose panel shows this pane. */
  readonly hostRef: ScopedThreadRef;
}) {
  const shell = useQuietThreadShell(props.paneRef);
  const host = useQuietThreadShell(props.hostRef);
  const m = useMessages();
  const providers = useEnvironmentProviders().get(props.paneRef.environmentId);
  if (shell === null || host === null) return null;
  const startedAt = compareStartedAt(shell, host);
  const finished = compareSideFinished(shell, startedAt);
  const elapsed = comparisonElapsed(shell, startedAt);
  const forkedFromHost =
    shell.lineage.relationshipToParent === "fork" &&
    shell.lineage.parentThreadId === props.hostRef.threadId;
  const forkedHost =
    host.lineage.relationshipToParent === "fork" &&
    host.lineage.parentThreadId === props.paneRef.threadId;
  return (
    <div className="flex h-9 shrink-0 items-center gap-2 border-b border-border pr-1 pl-3">
      <Columns2Icon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
      <h2 className="min-w-0 truncate text-xs font-medium">
        {compareModelLabel(shell.modelSelection, deriveProviderInstanceEntries(providers ?? []))}
      </h2>
      {elapsed === null ? null : (
        <span className="shrink-0 text-xs text-muted-foreground">{formatDuration(elapsed, m)}</span>
      )}
      <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
        {forkedFromHost || forkedHost ? null : <T>Started without the earlier conversation</T>}
      </span>
      {finished ? (
        <KeepReplyButton kept={props.paneRef} other={props.hostRef} onScreen={props.hostRef} />
      ) : null}
    </div>
  );
}

/** Stands in for the effort column while the picker chooses the model to compare with. */
export function ComparePickHint() {
  return (
    <div className="flex h-full flex-col gap-1 p-3 text-xs">
      <span className="font-medium">
        <T>Compare with…</T>
      </span>
      <span className="text-muted-foreground">
        <T>
          Pick a model or preset. Both agents receive your next message and can work in the same
          project files.
        </T>
      </span>
    </div>
  );
}

/** The picker footer's way into, and back out of, choosing a model to compare with. */
export function CompareWithButton(props: { readonly routeRef: ScopedThreadRef }) {
  const gt = useGT();
  const compareAtom = composerCompareAtom(scopedThreadKey(props.routeRef));
  const { picking } = useAtomValue(compareAtom);
  const button = (
    <Button
      size="xs"
      variant="ghost"
      onClick={() =>
        appAtomRegistry.update(compareAtom, picking ? cancelComparePick : startComparePick)
      }
    >
      <Columns2Icon />
      {picking ? <T>Cancel compare</T> : <T>Compare with…</T>}
    </Button>
  );
  return (
    <span className="ms-auto inline-flex">
      {picking ? (
        button
      ) : (
        <SharedTooltipTrigger
          render={button}
          label={gt("Runs the message on both models.")}
          side="top"
        />
      )}
    </span>
  );
}
