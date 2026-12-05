import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  freshAtlasSessionPlatePublished,
  freshAtlasSessionPrompt,
  freshAtlasSessionReadiness,
  freshAtlasSessionRunSettled,
} from "@t3tools/client-runtime/personal/session-mode";
import { runAtomCommand, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  CommandId,
  DEFAULT_PROVIDER_INTERACTION_MODE,
  MessageId,
  ThreadId,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import { msg } from "gt-react-native";

import * as Dialog from "../../../components/ui/Dialog";
import { m } from "../../../i18n/messages";
import * as Haptics from "../../../lib/appHaptics";
import { uuidv4 } from "../../../lib/uuid";
import { appAtomRegistry } from "../../../state/atom-registry";
import { orchestrationEnvironment } from "../../../state/orchestration";
import { mobilePreferencesAtom } from "../../../state/preferences";
import { readEnvironmentScope } from "../../../state/session";
import {
  environmentThreadDetails,
  environmentThreadShells,
  threadEnvironment,
} from "../../../state/threads";
import { refreshArchivedThreadsForEnvironment } from "../../archive/useArchivedThreadSnapshots";
import { readPersonalClientSettings } from "../host-client-settings";
import { lanePosition, saveLanePosition } from "./sessionReadingPosition";
import { sessionCoordinatorAtom, setSessionCoordinator } from "./sessionState";

/** The Mac waits as long for the new coordinator's Plate before giving up. */
const PLATE_TIMEOUT_MS = 5 * 60_000;

/** Coordinators whose fresh session is being prepared, by scoped thread key. */
const startingAtom = Atom.make<ReadonlySet<string>>(new Set<string>()).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile:session:fresh-atlas-starting"),
);

function setStarting(key: string, starting: boolean) {
  const next = new Set(appAtomRegistry.get(startingAtom));
  if (starting) next.add(key);
  else next.delete(key);
  appAtomRegistry.set(startingAtom, next);
}

export function useFreshAtlasSessionStarting(coordinator: ScopedThreadRef): boolean {
  return useAtomValue(startingAtom).has(scopedThreadKey(coordinator));
}

/** The prompt a new session starts with: this phone's edit, else the desktop app's. */
function readSessionStartPrompt(): string {
  const preferences = appAtomRegistry.get(mobilePreferencesAtom);
  const saved = AsyncResult.isSuccess(preferences)
    ? preferences.value.sessionModeStartPrompt
    : undefined;
  return saved ?? readPersonalClientSettings().sessionModeStartPrompt;
}

/** Resolves once the new coordinator's opening run has stopped, false after the timeout. */
function waitForOpeningRun(target: ScopedThreadRef): Promise<boolean> {
  const thread = environmentThreadDetails.quietThreadAtom(target);
  const items = environmentThreadDetails.timelineVisibleTurnItemsAtom(target);
  const settled = () =>
    freshAtlasSessionRunSettled(appAtomRegistry.get(thread)?.projection.runs[0]?.status);
  return new Promise((resolve) => {
    // Mounting the items keeps the thread's detail stream open for the Plate check after.
    const releaseItems = appAtomRegistry.mount(items);
    let timer: ReturnType<typeof setTimeout> | undefined;
    let unsubscribe = () => {};
    const finish = (value: boolean) => {
      if (timer !== undefined) clearTimeout(timer);
      unsubscribe();
      releaseItems();
      resolve(value);
    };
    unsubscribe = appAtomRegistry.subscribe(thread, () => {
      if (settled()) finish(true);
    });
    if (settled()) {
      finish(true);
      return;
    }
    timer = setTimeout(() => finish(false), PLATE_TIMEOUT_MS);
  });
}

/**
 * Starts a fresh Atlas coordinator beside `source`, as the Mac's "Start fresh Atlas session"
 * does: a new root thread on the coordinator's project, model and access, asked for the current
 * Plate only. Once its opening run completes with a Plate, one archive of `source` moves the
 * open lanes to it. The Session tab then shows the new coordinator if it still showed `source`.
 */
export async function startFreshAtlasSession(
  source: ScopedThreadRef,
  actions: {
    readonly openSession: (target: ScopedThreadRef) => void;
    readonly openThread: (target: ScopedThreadRef) => void;
  },
): Promise<void> {
  const key = scopedThreadKey(source);
  if (
    appAtomRegistry.get(startingAtom).has(key) ||
    !readEnvironmentScope(source.environmentId, AuthOrchestrationOperateScope)
  ) {
    return;
  }
  const coordinator = appAtomRegistry.get(environmentThreadShells.threadShellAtom(source));
  if (coordinator === null || freshAtlasSessionReadiness(coordinator) !== "ready") {
    Dialog.alert(m(msg("Wait for the original coordinator to finish its current work.")));
    return;
  }

  const { environmentId } = source;
  const target = scopeThreadRef(environmentId, ThreadId.make(uuidv4()));
  const { modelSelection, projectId, runtimeMode } = coordinator;
  const interactionMode = DEFAULT_PROVIDER_INTERACTION_MODE;
  const createdAt = new Date().toISOString();
  setStarting(key, true);
  void Haptics.selectionAsync();
  let created = false;
  try {
    const launched = await runAtomCommand(
      appAtomRegistry,
      threadEnvironment.startTurn,
      {
        environmentId,
        input: {
          threadId: target.threadId,
          modelSelection,
          runtimeMode,
          interactionMode,
          bootstrap: {
            createThread: {
              projectId,
              title: m(msg("Atlas session")),
              modelSelection,
              runtimeMode,
              interactionMode,
              branch: null,
              worktreePath: null,
              createdAt,
            },
          },
          message: {
            messageId: MessageId.make(uuidv4()),
            role: "user",
            attachments: [],
            text: freshAtlasSessionPrompt(readSessionStartPrompt(), source.threadId),
          },
        },
      },
      { reportFailure: false },
    );
    if (launched._tag === "Failure") throw squashAtomCommandFailure(launched);
    created = true;
    const settled = await waitForOpeningRun(target);
    const run = appAtomRegistry.get(environmentThreadDetails.quietThreadAtom(target))?.projection
      .runs[0];
    if (
      !settled ||
      run?.status !== "completed" ||
      !freshAtlasSessionPlatePublished(
        appAtomRegistry.get(environmentThreadDetails.timelineVisibleTurnItemsAtom(target)),
      )
    ) {
      throw new Error(m(msg("The new coordinator did not publish a Plate.")));
    }
    const archived = await runAtomCommand(
      appAtomRegistry,
      orchestrationEnvironment.v2.dispatchCommand,
      {
        environmentId,
        input: {
          type: "thread.archive",
          commandId: CommandId.make(`${target.threadId}:replace-atlas-session`),
          threadId: source.threadId,
          continuationTargetThreadId: target.threadId,
          sessionReplacementRunId: run.id,
        },
      },
      { reportFailure: false },
    );
    if (archived._tag === "Failure") throw squashAtomCommandFailure(archived);
    refreshArchivedThreadsForEnvironment(environmentId);
    // The lanes move over, so each pager keeps its place, as a continuation does.
    for (const lane of ["session", "needs-you"] as const) {
      saveLanePosition(scopedThreadKey(target), lane, lanePosition(key, lane));
    }
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    const shown = appAtomRegistry.get(sessionCoordinatorAtom);
    if (shown !== null && scopedThreadKey(shown) === key) {
      setSessionCoordinator(target);
    } else {
      Dialog.alert(m(msg("Fresh Atlas session ready")), undefined, [
        { text: m(msg("Not now")), style: "cancel" },
        { text: m(msg("Open session")), onPress: () => actions.openSession(target) },
      ]);
    }
  } catch (error) {
    Dialog.alert(
      m(msg("Could not switch to a fresh Atlas session")),
      errorDisplayMessage(error, m) ?? m(msg("The original session is still open.")),
      created
        ? [
            { text: m(msg("OK")), style: "cancel" },
            { text: m(msg("Open new conversation")), onPress: () => actions.openThread(target) },
          ]
        : undefined,
    );
  } finally {
    setStarting(key, false);
  }
}
