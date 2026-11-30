import type { PendingUserInputDraftAnswer } from "@t3tools/client-runtime/state/pending-user-input";
import { type RuntimeRequestId } from "@t3tools/contracts";
import { pruneResolvedUserInputDrafts } from "@t3tools/client-runtime/state/thread-requests";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";

import { writeFileAtomically } from "../lib/atomic-file";
import { SerializedAsyncQueue } from "../lib/serialized-async-queue";

export type UserInputDraftsByRequestKey = Record<
  string,
  Record<string, PendingUserInputDraftAnswer>
>;

export interface UserInputDraftStorage {
  readonly load: () => Promise<UserInputDraftsByRequestKey>;
  readonly save: (drafts: UserInputDraftsByRequestKey) => Promise<void>;
}

const USER_INPUT_DRAFTS_FILE = "user-input-drafts.json";
const MAX_PERSISTED_REQUESTS = 200;

function sanitizeDraftAnswer(raw: unknown): PendingUserInputDraftAnswer | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  const selectedOptionValues = Array.isArray(record.selectedOptionValues)
    ? record.selectedOptionValues.filter((entry): entry is string => typeof entry === "string")
    : undefined;
  const customAnswer = typeof record.customAnswer === "string" ? record.customAnswer : undefined;
  const hasSelected = selectedOptionValues !== undefined && selectedOptionValues.length > 0;
  const hasCustom = customAnswer !== undefined && customAnswer.length > 0;
  if (!hasSelected && !hasCustom) return null;
  return {
    ...(hasSelected ? { selectedOptionValues } : {}),
    ...(hasCustom ? { customAnswer } : {}),
  };
}

export function sanitizeUserInputDrafts(raw: unknown): UserInputDraftsByRequestKey {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return {};
  const result: UserInputDraftsByRequestKey = {};
  let count = 0;
  for (const [requestKey, rawQuestions] of Object.entries(raw as Record<string, unknown>)) {
    if (count >= MAX_PERSISTED_REQUESTS) break;
    if (typeof rawQuestions !== "object" || rawQuestions === null || Array.isArray(rawQuestions)) {
      continue;
    }
    const questions: Record<string, PendingUserInputDraftAnswer> = {};
    let hasAny = false;
    for (const [questionId, rawAnswer] of Object.entries(rawQuestions as Record<string, unknown>)) {
      const answer = sanitizeDraftAnswer(rawAnswer);
      if (answer !== null) {
        questions[questionId] = answer;
        hasAny = true;
      }
    }
    if (hasAny) {
      result[requestKey] = questions;
      count += 1;
    }
  }
  return result;
}

export const mobileUserInputDraftStorage: UserInputDraftStorage = {
  load: async () => {
    try {
      const { File, Paths } = await import("expo-file-system");
      const file = new File(Paths.document, USER_INPUT_DRAFTS_FILE);
      if (!file.exists) return {};
      return sanitizeUserInputDrafts(JSON.parse(await file.text()));
    } catch {
      return {};
    }
  },
  save: async (drafts) => {
    try {
      const { File, Paths } = await import("expo-file-system");
      const file = new File(Paths.document, USER_INPUT_DRAFTS_FILE);
      await writeFileAtomically(file, JSON.stringify(sanitizeUserInputDrafts(drafts)));
    } catch (error) {
      console.warn("[user-input-drafts] failed to persist drafts", error);
    }
  },
};

interface ThreadPruneRecord {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly pendingRequestIds: ReadonlyArray<RuntimeRequestId>;
}

/**
 * Serializes cold-launch hydration and atomic saves for pending-question answer drafts.
 * Edits or request resolutions made before hydration completes always win over disk state.
 */
export function createUserInputDraftStore(options: {
  readonly storage: UserInputDraftStorage;
  readonly read: () => UserInputDraftsByRequestKey;
  readonly write: (next: UserInputDraftsByRequestKey) => void;
}) {
  const queue = new SerializedAsyncQueue();
  let hydrated = false;
  let hydrationPromise: Promise<void> | null = null;
  let saveQueued = false;
  const touchedRequestKeys = new Set<string>();
  const pendingPrunes = new Map<string, ThreadPruneRecord>();

  const scheduleSave = () => {
    void ensureLoaded();
    if (saveQueued) return;
    saveQueued = true;
    void queue.run(async () => {
      saveQueued = false;
      await options.storage.save(options.read());
    });
  };

  const ensureLoaded = (): Promise<void> => {
    if (hydrationPromise !== null) return hydrationPromise;
    hydrationPromise = queue.run(async () => {
      const loaded = sanitizeUserInputDrafts(await options.storage.load());
      let merged: UserInputDraftsByRequestKey = loaded;
      for (const prune of pendingPrunes.values()) {
        merged = pruneResolvedUserInputDrafts(
          merged,
          prune.environmentId,
          prune.threadId,
          prune.pendingRequestIds,
        );
      }
      const live = options.read();
      const next: UserInputDraftsByRequestKey = {};
      for (const [key, value] of Object.entries(merged)) {
        if (!touchedRequestKeys.has(key)) next[key] = value;
      }
      for (const [key, value] of Object.entries(live)) {
        next[key] = value;
      }
      hydrated = true;
      const prunedOrEdited = merged !== loaded || touchedRequestKeys.size > 0;
      touchedRequestKeys.clear();
      pendingPrunes.clear();
      options.write(next);
      if (prunedOrEdited) {
        await options.storage.save(next);
      }
    });
    return hydrationPromise;
  };

  const updateRequest = (
    requestKey: string,
    updater: (
      current: Record<string, PendingUserInputDraftAnswer> | undefined,
    ) => Record<string, PendingUserInputDraftAnswer>,
  ) => {
    if (!hydrated) touchedRequestKeys.add(requestKey);
    const current = options.read();
    options.write({
      ...current,
      [requestKey]: updater(current[requestKey]),
    });
    scheduleSave();
  };

  const pruneThread = (
    environmentId: EnvironmentId,
    threadId: ThreadId,
    pendingRequestIds: ReadonlyArray<RuntimeRequestId>,
  ) => {
    if (!hydrated) {
      pendingPrunes.set(`${environmentId}:${threadId}`, {
        environmentId,
        threadId,
        pendingRequestIds,
      });
      void ensureLoaded();
    }
    const current = options.read();
    const pruned = pruneResolvedUserInputDrafts(
      current,
      environmentId,
      threadId,
      pendingRequestIds,
    );
    if (pruned !== current) {
      options.write(pruned);
      scheduleSave();
    }
  };

  const flush = (): Promise<void> => queue.run(async () => {});

  return {
    ensureLoaded,
    updateRequest,
    pruneThread,
    flush,
  };
}
