import { RegistryContext } from "@effect/atom-react";
import {
  EMPTY_ENVIRONMENT_THREAD_STATE,
  type EnvironmentThreadState,
} from "@t3tools/client-runtime/state/threads";
import {
  EnvironmentId,
  MessageId,
  ProjectId,
  ProviderInstanceId,
  RunId,
  ThreadId,
  TurnItemId,
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

const ref = { environmentId: EnvironmentId.make("env-1"), threadId: ThreadId.make("thread-1") };

const harness = vi.hoisted(() => ({
  state: null as unknown as Atom.Writable<AsyncResult.AsyncResult<EnvironmentThreadState>>,
}));

vi.mock("./use-thread-selection", () => ({
  useThreadSelection: () => ({ selectedThreadDetailRef: ref }),
}));
vi.mock("./threads", async () => {
  const { createEnvironmentThreadDetailAtoms } =
    await import("@t3tools/client-runtime/state/threads");
  return { environmentThreadDetails: createEnvironmentThreadDetailAtoms(() => harness.state) };
});

import {
  useAssistantMessageText,
  useQuietThreadStructure,
  useSelectedThreadDetailLoadState,
  useTimelineVisibleTurnItems,
} from "./use-thread-detail";

const NOW = DateTime.makeUnsafe("2026-07-29T12:00:00.000Z");

const reply: OrchestrationV2TurnItem = {
  id: TurnItemId.make("item-reply"),
  threadId: ref.threadId,
  runId: RunId.make("run-1"),
  nodeId: null,
  providerThreadId: null,
  providerTurnId: null,
  nativeItemRef: null,
  parentItemId: null,
  ordinal: 1,
  status: "running",
  title: null,
  startedAt: NOW,
  completedAt: null,
  updatedAt: NOW,
  type: "assistant_message",
  messageId: MessageId.make("message-reply"),
  text: "Hel",
  streaming: true,
};

const projection: OrchestrationV2ThreadProjection = {
  thread: {
    id: ref.threadId,
    projectId: ProjectId.make("project-1"),
    title: "Thread",
    providerInstanceId: ProviderInstanceId.make("codex"),
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    activeProviderThreadId: null,
    lineage: { rootThreadId: ref.threadId, parentThreadId: null, relationshipToParent: null },
    forkedFrom: null,
    createdBy: "user",
    creationSource: "mobile",
    createdAt: NOW,
    updatedAt: NOW,
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    lastVisitedAt: null,
    deletedAt: null,
  },
  runs: [],
  attempts: [],
  nodes: [],
  subagents: [],
  providerSessions: [],
  providerThreads: [],
  providerTurns: [],
  runtimeRequests: [],
  messages: [],
  plans: [],
  turnItems: [],
  checkpointScopes: [],
  checkpoints: [],
  contextHandoffs: [],
  contextTransfers: [],
  visibleTurnItems: [],
  updatedAt: NOW,
};

// Like an applied event, a new state replaces only the item; the projection's other fields stay.
function stateWith(item: OrchestrationV2TurnItem): AsyncResult.AsyncResult<EnvironmentThreadState> {
  return AsyncResult.success({
    ...EMPTY_ENVIRONMENT_THREAD_STATE,
    data: Option.some({
      ...projection,
      turnItems: [item],
      visibleTurnItems: [
        {
          position: 0,
          visibility: "local",
          sourceThreadId: ref.threadId,
          sourceItemId: item.id,
          item,
        },
      ],
    }),
    status: "live",
  });
}

it("re-renders only the streaming reply's reader while its text grows", () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  harness.state = Atom.make(stateWith(reply));
  const registry = AtomRegistry.make();
  const renders = { thread: 0, reply: 0 };
  let shownText: string | null = null;
  // What the route, detail screen and composer read about the thread.
  function ThreadReader() {
    useSelectedThreadDetailLoadState();
    useQuietThreadStructure(ref);
    useTimelineVisibleTurnItems(ref);
    renders.thread++;
    return null;
  }
  function ReplyReader() {
    shownText = useAssistantMessageText(ref, reply.id);
    renders.reply++;
    return null;
  }
  const root = createRoot(document.createElement("div"));
  act(() =>
    root.render(
      <RegistryContext.Provider value={registry}>
        <ThreadReader />
        <ReplyReader />
      </RegistryContext.Provider>,
    ),
  );
  try {
    expect(renders).toEqual({ thread: 1, reply: 1 });

    act(() => registry.set(harness.state, stateWith({ ...reply, text: "Hello" })));
    act(() => registry.set(harness.state, stateWith({ ...reply, text: "Hello there" })));
    expect(shownText).toBe("Hello there");
    expect(renders).toEqual({ thread: 1, reply: 3 });

    act(() =>
      registry.set(
        harness.state,
        stateWith({ ...reply, text: "Hello there.", streaming: false, status: "completed" }),
      ),
    );
    expect(shownText).toBe("Hello there.");
    expect(renders.thread).toBe(2);
  } finally {
    act(() => root.unmount());
    registry.dispose();
  }
});
