import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { type Recording, recordingThreadTag } from "@t3tools/contracts";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

import { TodayRecordingsSection } from "./TodayRecordingsSection";

const commands = vi.hoisted(() => ({
  hosts: vi.fn(),
  importRecordings: vi.fn(),
  getRecording: vi.fn(),
  enqueue: vi.fn(),
  openThread: vi.fn(),
  queuedThreadKeys: new Set<string>(),
}));

vi.mock("@react-navigation/native", async () => {
  const { useEffect } = await import("react");
  return { useFocusEffect: (focus: () => void) => useEffect(focus, [focus]) };
});
vi.mock("@effect/atom-react", () => ({ useAtomValue: (value: unknown) => value }));
vi.mock("@t3tools/client-runtime/state/runtime", () => ({
  isAtomCommandInterrupted: () => false,
  runAtomCommand: (_: unknown, command: (input: unknown) => unknown, input: unknown) =>
    command(input),
  squashAtomCommandFailure: ({ cause }: { cause: unknown }) => cause,
}));
vi.mock("expo-haptics", () => ({ notificationAsync: async () => {} }));
vi.mock("react-native", () => ({
  View: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock("../../../components/ui/AppActivityIndicator", () => ({
  AppActivityIndicator: () => <span role="progressbar" />,
}));
vi.mock("../../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../../components/ui/AppText", () => ({
  AppText: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}));
vi.mock("../../../components/ui/Button", () => ({
  Button: (props: { label: string; onPress: () => void; disabled?: boolean }) => (
    <button type="button" onClick={props.onPress} disabled={props.disabled}>
      {props.label}
    </button>
  ),
}));
vi.mock("../../../components/ui/Dialog", () => ({ alert: vi.fn(), confirm: vi.fn() }));
vi.mock("../../../components/ui/ListRow", () => ({
  ListRow: (props: { label: string; description?: string }) => (
    <div>
      {props.label}
      {props.description}
    </div>
  ),
}));
vi.mock("../../../components/ui/ListSection", () => ({
  ListSection: (props: { children: ReactNode; footer?: string; trailing?: ReactNode }) => (
    <section>
      {props.trailing}
      {props.children}
      {props.footer}
    </section>
  ),
}));
vi.mock("../../../lib/uuid", () => ({ uuidv4: () => "test-uuid" }));
vi.mock("../../../state/atom-registry", () => ({
  appAtomRegistry: {
    get: (atom: unknown) =>
      atom === "queuedThreadKeysAtom" ? commands.queuedThreadKeys : new Map(),
  },
}));
vi.mock("../../../state/presentation", () => ({ connectedEnvironmentIdsAtom: ["mac"] }));
vi.mock("../../../state/server", () => ({
  environmentServerConfigsAtom: {},
  serverEnvironment: {
    importRecordings: commands.importRecordings,
    getRecording: commands.getRecording,
  },
}));
vi.mock("../../../state/session", () => {
  const operable = new Set(["mac"]);
  return { readEnvironmentScope: () => true, useEnvironmentsWithScope: () => operable };
});
vi.mock("../../../state/thread-outbox", () => ({ enqueueThreadOutboxMessage: commands.enqueue }));
vi.mock("../../../state/threads", () => ({ threadEnvironment: { unarchive: vi.fn() } }));
vi.mock("../../../state/use-atom-command", () => ({
  useAtomCommand: (command: unknown) => command,
}));
vi.mock("../../../state/use-thread-outbox", () => ({
  queuedThreadKeysAtom: "queuedThreadKeysAtom",
  useQueuedThreadKeys: () => commands.queuedThreadKeys,
}));
vi.mock("../../archive/useArchivedThreadSnapshots", () => ({
  refreshArchivedThreadsForEnvironment: () => {},
}));
vi.mock("../personalSettings", () => ({ readConnectedServerConfigs: commands.hosts }));

function setup() {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  commands.hosts.mockReset();
  commands.importRecordings.mockReset();
  commands.getRecording.mockReset();
  commands.enqueue.mockReset();
  commands.openThread.mockReset();
  commands.queuedThreadKeys.clear();
  commands.hosts.mockReturnValue([]);
  commands.enqueue.mockResolvedValue(undefined);
  const container = document.createElement("div");
  const root = createRoot(container);
  let refresh: (() => Promise<void>) | null = null;
  const onRegisterRefresh = (next: (() => Promise<void>) | null) => {
    refresh = next;
  };
  return {
    container,
    refresh: () => refresh!(),
    render: (threads: ReadonlyArray<EnvironmentThreadShell> = []) =>
      act(() =>
        root.render(
          <TodayRecordingsSection
            threads={threads}
            nowMs={Date.parse("2026-11-30T12:00:00Z")}
            onOpenThread={commands.openThread}
            onArchiveThread={async () => true}
            onToast={() => {}}
            onRegisterRefresh={onRegisterRefresh}
          />,
        ),
      ),
    [Symbol.dispose]() {
      act(() => root.unmount());
      vi.unstubAllGlobals();
    },
  };
}

it("keeps pull-to-refresh and the spinner with an import already started on focus", async () => {
  using section = setup();
  const initial = Promise.withResolvers<{ _tag: "Success" }>();
  const next = Promise.withResolvers<{ _tag: "Success" }>();
  commands.hosts.mockReturnValue([
    {
      environmentId: "mac",
      label: "Mac",
      config: {
        environment: { capabilities: { recordings: true } },
        settings: { recordingsCommand: "/test/recordings", recordingsProject: "today" },
      },
    },
  ]);
  commands.importRecordings.mockReturnValueOnce(initial.promise).mockReturnValueOnce(next.promise);
  section.render();
  let pull: Promise<void> | undefined;
  await act(async () => {
    pull = section.refresh();
  });
  expect(commands.importRecordings).toHaveBeenCalledTimes(1);
  expect(section.container.querySelector("[role=progressbar]")).not.toBeNull();
  await act(async () => {
    initial.resolve({ _tag: "Success" });
    await pull;
  });
  expect(section.container.querySelector("[role=progressbar]")).toBeNull();
  await act(async () => {
    pull = section.refresh();
  });
  expect(commands.importRecordings).toHaveBeenCalledTimes(2);
  await act(async () => {
    next.resolve({ _tag: "Success" });
    await pull;
  });
});

function recordingThread(recordingId: string): EnvironmentThreadShell {
  return {
    id: "recording-thread",
    environmentId: "mac",
    title: "Imported title",
    archivedAt: null,
    deletedAt: null,
    latestRun: null,
    latestUserMessageAt: null,
    createdAt: "2026-11-28T10:00:00.000Z",
    source: { tags: [recordingThreadTag(recordingId)] },
  } as unknown as EnvironmentThreadShell;
}

function recordingResponse(thread: EnvironmentThreadShell): { _tag: "Success"; value: Recording } {
  return {
    _tag: "Success",
    value: {
      id: "recording",
      title: "Full recording title",
      source: "Phone",
      people: ["Taylor"],
      recordedAt: thread.createdAt,
      transcriptPath: null,
      preview: null,
      transcript: "",
    },
  };
}

it("shares pending metadata with a draft click", async () => {
  using section = setup();
  const pending = Promise.withResolvers<ReturnType<typeof recordingResponse>>();
  commands.getRecording.mockReturnValue(pending.promise);
  const thread = recordingThread("metadata-request");
  section.render([thread]);
  await act(async () => {});
  section.render([{ ...thread }]);
  const draft = [...section.container.querySelectorAll("button")].find(
    (button) => button.textContent === "Draft follow-up",
  );
  await act(async () => draft!.click());
  expect(commands.getRecording).toHaveBeenCalledTimes(1);
  await act(async () => pending.resolve(recordingResponse(thread)));
  expect(commands.enqueue).toHaveBeenCalledTimes(1);
});

it("renders arriving metadata after new thread data refreshed the row", async () => {
  using section = setup();
  const pending = Promise.withResolvers<ReturnType<typeof recordingResponse>>();
  commands.getRecording.mockReturnValue(pending.promise);
  const thread = recordingThread("metadata-rerender");
  section.render([thread]);
  await act(async () => {});
  section.render([{ ...thread }]);
  await act(async () => pending.resolve(recordingResponse(thread)));
  expect(commands.getRecording).toHaveBeenCalledTimes(1);
  expect(section.container.textContent).toContain("Full recording title");
  expect(section.container.textContent).toContain("Phone · Taylor");
});

it("rechecks missing metadata when the user asks to draft a follow-up", async () => {
  using section = setup();
  const thread = recordingThread("metadata-manual-retry");
  commands.getRecording
    .mockResolvedValueOnce({ _tag: "Success", value: null })
    .mockResolvedValueOnce(recordingResponse(thread));
  section.render([thread]);
  await act(async () => {});

  const draft = [...section.container.querySelectorAll("button")].find(
    (button) => button.textContent === "Draft follow-up",
  );
  await act(async () => draft!.click());
  expect(commands.getRecording).toHaveBeenCalledTimes(2);
  expect(commands.enqueue).toHaveBeenCalledTimes(1);
});

it("opens the thread instead of re-enqueueing when a follow-up is already queued", async () => {
  using section = setup();
  const thread = recordingThread("already-queued");
  commands.getRecording.mockResolvedValue(recordingResponse(thread));
  commands.queuedThreadKeys.add(`${thread.environmentId}:${thread.id}`);
  section.render([thread]);
  await act(async () => {});

  const button = [...section.container.querySelectorAll("button")].find(
    (candidate) => candidate.textContent === "Follow-up queued",
  );
  expect(button).toBeDefined();
  await act(async () => button!.click());
  expect(commands.enqueue).not.toHaveBeenCalled();
  expect(commands.openThread).toHaveBeenCalledWith(thread.environmentId, thread.id);
});

it("suppresses enqueue if the thread becomes queued while metadata is loading", async () => {
  using section = setup();
  const pending = Promise.withResolvers<ReturnType<typeof recordingResponse>>();
  commands.getRecording.mockReturnValue(pending.promise);
  const thread = recordingThread("queued-mid-flight");
  section.render([thread]);
  await act(async () => {});

  const draft = [...section.container.querySelectorAll("button")].find(
    (button) => button.textContent === "Draft follow-up",
  );
  await act(async () => draft!.click());
  commands.queuedThreadKeys.add(`${thread.environmentId}:${thread.id}`);
  await act(async () => pending.resolve(recordingResponse(thread)));
  expect(commands.enqueue).not.toHaveBeenCalled();
  expect(commands.openThread).toHaveBeenCalledWith(thread.environmentId, thread.id);
});
