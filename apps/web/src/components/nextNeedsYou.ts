import { useAtomValue } from "@effect/atom-react";
import {
  countOtherNeedsYou,
  createNeedsYouQueueAtom,
  createNextNeedsYouSession,
  listNeedsYouThreads,
  type NeedsYouEntry,
} from "@t3tools/client-runtime/personal/needs-you";
import type { AnyRouter } from "@tanstack/react-router";
import { Atom, type AtomRegistry } from "effect/reactivity";
import { msg } from "gt-react";

import { getClientSettings } from "../hooks/useSettings";
import { m } from "../i18n/messages";
import { environmentThreadShells } from "../state/threads";
import { stuckThreadsAtom } from "../stuckThreads";
import { buildThreadRouteParams } from "../threadRoutes";
import { readOpenThreadKey } from "./BackgroundThreadAnnouncer";
import { toastManager } from "./ui/toast";

export type { NeedsYouEntry } from "@t3tools/client-runtime/personal/needs-you";

/** The threads Next visits, oldest first. Kept by identity while the keys and order hold. */
const needsYouQueueAtom = createNeedsYouQueueAtom({
  threadShellsAtom: environmentThreadShells.quietThreadShellsAtom,
  delegatedUnderParentAtom: environmentThreadShells.delegatedUnderParentAtom,
  stuckThreadsAtom,
}).pipe(Atom.keepAlive);

/** Every thread that needs the user, oldest wait first. */
export function useNeedsYouQueue(): ReadonlyArray<NeedsYouEntry> {
  return useAtomValue(needsYouQueueAtom);
}

export function useNextNeedsYouCount(currentKey: string | null): number {
  return countOtherNeedsYou(useAtomValue(needsYouQueueAtom), currentKey);
}

let openNextNeedsYou: () => void = () => {};

/** Opens the next thread that needs the user, or says nothing else does. */
export function goToNextNeedsYou(): void {
  openNextNeedsYou();
}

/** Runs Next and its auto-advance for the life of the app. */
export function startNextNeedsYou(
  registry: AtomRegistry.AtomRegistry,
  router: AnyRouter,
): () => void {
  const session = createNextNeedsYouSession({
    initialOpenKey: readOpenThreadKey(router),
    readQueue: () =>
      listNeedsYouThreads(
        registry.get(environmentThreadShells.quietThreadShellsAtom),
        registry.get(environmentThreadShells.delegatedUnderParentAtom),
        new Date().toISOString(),
        registry.get(stuckThreadsAtom),
      ),
    open: (next) =>
      void router.navigate({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams(next.ref),
      }),
    onNothingElse: () =>
      toastManager.add({
        id: "next-needs-you-none",
        type: "info",
        title: m(msg("Nothing else needs you")),
        timeout: 2000,
      }),
    autoAdvance: () => getClientSettings().nextNeedsYouAutoAdvance,
  });
  openNextNeedsYou = session.goNext;

  const unsubscribes = [
    registry.subscribe(needsYouQueueAtom, (queue) => session.queueChanged(queue)),
    router.subscribe("onResolved", () => session.openKeyChanged(readOpenThreadKey(router))),
  ];
  return () => {
    openNextNeedsYou = () => {};
    for (const unsubscribe of unsubscribes) unsubscribe();
  };
}
