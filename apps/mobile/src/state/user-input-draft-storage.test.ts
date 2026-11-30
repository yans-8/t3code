import { userInputDraftKey } from "@t3tools/client-runtime/state/thread-requests";
import { EnvironmentId, RuntimeRequestId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

import {
  createUserInputDraftStore,
  sanitizeUserInputDrafts,
  type UserInputDraftsByRequestKey,
} from "./user-input-draft-storage";

const envId = EnvironmentId.make("env-1");
const threadId = ThreadId.make("thread-1");
const req1 = RuntimeRequestId.make("req-1");
const req2 = RuntimeRequestId.make("req-2");
const key1 = userInputDraftKey(envId, threadId, req1);
const key2 = userInputDraftKey(envId, threadId, req2);

describe("user-input-draft-storage", () => {
  it("sanitizes corrupt payloads and strips empty or derived fields", () => {
    expect(sanitizeUserInputDrafts(null)).toEqual({});
    expect(sanitizeUserInputDrafts(["bad"])).toEqual({});
    expect(
      sanitizeUserInputDrafts({
        [key1]: {
          q1: {
            selectedOptionValues: ["opt-a", 42],
            customAnswer: "custom",
            attachmentCount: 3,
            attachmentsBlocked: true,
          },
          q2: { selectedOptionValues: [], customAnswer: "" },
        },
        emptyReq: { q1: {} },
      }),
    ).toEqual({
      [key1]: {
        q1: {
          selectedOptionValues: ["opt-a"],
          customAnswer: "custom",
        },
      },
    });
  });

  it("persists selections across a simulated cold relaunch and drops them on resolution", async () => {
    let persisted: UserInputDraftsByRequestKey = {};
    const storage = {
      load: vi.fn(async () => structuredClone(persisted)),
      save: vi.fn(async (next: UserInputDraftsByRequestKey) => {
        persisted = structuredClone(sanitizeUserInputDrafts(next));
      }),
    };

    // Session 1: select an option and type a custom answer.
    let state1: UserInputDraftsByRequestKey = {};
    const store1 = createUserInputDraftStore({
      storage,
      read: () => state1,
      write: (next) => {
        state1 = next;
      },
    });
    store1.updateRequest(key1, () => ({
      q1: { selectedOptionValues: ["Allow"], customAnswer: "Ship it" },
    }));
    await store1.flush();
    expect(persisted).toEqual({
      [key1]: { q1: { selectedOptionValues: ["Allow"], customAnswer: "Ship it" } },
    });

    // Session 2 (cold relaunch): empty in-memory atom hydrates from disk.
    let state2: UserInputDraftsByRequestKey = {};
    const store2 = createUserInputDraftStore({
      storage,
      read: () => state2,
      write: (next) => {
        state2 = next;
      },
    });
    await store2.ensureLoaded();
    expect(state2).toEqual({
      [key1]: { q1: { selectedOptionValues: ["Allow"], customAnswer: "Ship it" } },
    });

    // Request resolves -> removed from memory and disk.
    store2.pruneThread(envId, threadId, []);
    await store2.flush();
    expect(state2).toEqual({});
    expect(persisted).toEqual({});
  });

  it("preserves live edits and prunes resolved requests made before disk hydration completes", async () => {
    const diskLoad = Promise.withResolvers<UserInputDraftsByRequestKey>();
    let saved: UserInputDraftsByRequestKey | null = null;
    const storage = {
      load: vi.fn(() => diskLoad.promise),
      save: vi.fn(async (next: UserInputDraftsByRequestKey) => {
        saved = structuredClone(sanitizeUserInputDrafts(next));
      }),
    };

    let state: UserInputDraftsByRequestKey = {};
    const store = createUserInputDraftStore({
      storage,
      read: () => state,
      write: (next) => {
        state = next;
      },
    });

    const loading = store.ensureLoaded();
    // Before disk returns: req1 resolved elsewhere, and user edited req2 locally.
    store.pruneThread(envId, threadId, [req2]);
    store.updateRequest(key2, () => ({
      q1: { selectedOptionValues: ["LiveChoice"] },
    }));

    diskLoad.resolve({
      [key1]: { q1: { selectedOptionValues: ["StaleResolved"] } },
      [key2]: { q1: { selectedOptionValues: ["OldChoice"] } },
    });

    await loading;
    await store.flush();

    expect(state).toEqual({
      [key2]: { q1: { selectedOptionValues: ["LiveChoice"] } },
    });
    expect(saved).toEqual({
      [key2]: { q1: { selectedOptionValues: ["LiveChoice"] } },
    });
  });
});
