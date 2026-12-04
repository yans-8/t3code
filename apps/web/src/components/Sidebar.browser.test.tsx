import appCss from "../index.css?inline";
import type { EnvironmentServerConfig } from "@t3tools/client-runtime/connection";
import {
  scopedThreadKey,
  scopeProjectRef,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import * as shelfHooks from "../state/olderSettledShelf";
import { createWorkspaceFocusController, workspaceAreaProps } from "../lib/workspaceFocus";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  DEFAULT_CLIENT_SETTINGS,
  EnvironmentId,
  type LocalApi,
  ProjectId,
  ProviderInstanceId,
  RunId,
  ThreadId,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { isMacPlatform } from "@t3tools/shared/keybindings";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { act, fakeTimers, render } from "../../test/render";
import { openCommandPalette } from "../commandPaletteBus";
import { DraftId, useComposerDraftStore } from "../composerDraftStore";
import { makeThreadFixture } from "../test-fixtures";
import { useThreadUndoNotice } from "../hooks/showThreadUndoNotice";
import { useHandleNewThread } from "../hooks/useHandleNewThread";
import { useNowMinute } from "../hooks/useNowMinute";
import { __setClientSettingsForTests, getClientSettings } from "../hooks/useSettings";
import { useThreadFolders } from "../hooks/useThreadFolders";
import { useThreadRouteTarget } from "../hooks/useThreadRouteTarget";
import {
  readThreadShell,
  useProjects,
  useServerConfigs,
  useQuietThreadShells,
} from "../state/entities";
import {
  readEnvironment,
  useConnectedEnvironmentIds,
  usePrimaryEnvironmentId,
} from "../state/environments";
import { readEnvironmentScope, useEnvironmentScope } from "../state/session";
import { useOrchestrationCommand } from "../state/use-orchestration-command";
import { useTerminalUiStateStore } from "../terminalUiStateStore";
import {
  parsePersistedState,
  persistState,
  PERSISTED_STATE_KEY,
  useUiStateStore,
} from "../uiStateStore";
import { useThreadSelectionStore } from "../threadSelectionStore";
import { readLocalApi } from "../localApi";
import type { Project } from "../types";
import Sidebar from "./Sidebar";
import { THREAD_JUMP_HINT_SHOW_DELAY_MS } from "./Sidebar.logic";
import { SortableThreadRow } from "./sidebar/SidebarThreadRow";
import { SidebarProvider, useSidebar } from "./ui/sidebar";

vi.mock(import("../state/olderSettledShelf"), async (original) => {
  const actual = await original();
  return { ...actual, useOlderSettledShelf: vi.fn(actual.useOlderSettledShelf) };
});
vi.mock("../state/entities", { spy: true });
vi.mock("../state/environments", { spy: true });
vi.mock("../hooks/useHandleNewThread", { spy: true });
vi.mock("../hooks/useNowMinute", { spy: true });
vi.mock("../hooks/useThreadFolders", { spy: true });
vi.mock("../hooks/useThreadRouteTarget", { spy: true });
vi.mock("./sidebar/SidebarThreadRow", { spy: true });
vi.mock("../state/session", { spy: true });
vi.mock("../state/use-orchestration-command", { spy: true });
vi.mock("../localApi", { spy: true });
vi.mock("@t3tools/client-runtime/state/runtime", { spy: true });
vi.mock(import("../state/server"), async (original) => {
  const { Atom } = await import("effect/reactivity");
  const { compileResolvedKeybindingsConfig } = await import("@t3tools/shared/keybindings");
  // The desktop defaults: holding Mod alone already matches a thread jump.
  const keybindings = compileResolvedKeybindingsConfig([
    { key: "mod+1", command: "thread.jump.1" },
    { key: "mod+2", command: "thread.jump.2" },
    { key: "mod+shift+[", command: "thread.previous" },
  ]);
  return { ...(await original()), primaryServerKeybindingsAtom: Atom.make(keybindings) };
});
vi.mock("../commandPaletteBus", () => ({
  openCommandPalette: vi.fn(),
  isCommandPaletteOpen: () => false,
}));
vi.mock("./sidebar/SidebarChrome", () => ({
  SidebarChromeHeader: () => null,
  SidebarChromeFooter: () => null,
}));

function project(id: string): Project {
  return {
    id: ProjectId.make(id),
    environmentId: EnvironmentId.make("local"),
    title: id,
    workspaceRoot: `/projects/${id}`,
    repositoryIdentity: null,
    defaultModelSelection: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    scripts: [],
  };
}

describe("sidebar header new thread", () => {
  it.each([
    { mode: "normal", count: 2, shift: false, picker: true },
    { mode: "boring", count: 2, shift: false, picker: true },
    { mode: "boring", count: 2, shift: true, picker: false },
    { mode: "boring", count: 1, shift: false, picker: false },
  ] as const)("$mode sidebar, $count projects, shift=$shift: picker=$picker", async (scenario) => {
    using stack = new DisposableStack();
    const previousSettings = getClientSettings();
    stack.defer(() => __setClientSettingsForTests(previousSettings));
    __setClientSettingsForTests({
      ...DEFAULT_CLIENT_SETTINGS,
      boringSidebarEnabled: scenario.mode === "boring",
    });
    const projects = [project("active"), project("idle")].slice(0, scenario.count);
    const currentProjectRef = {
      environmentId: projects[0]!.environmentId,
      projectId: projects[0]!.id,
    };
    const startThread = vi.fn().mockResolvedValue(null);
    vi.mocked(useProjects).mockReturnValue(projects);
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: null,
      defaultProjectRef: currentProjectRef,
      defaultProjectFallbackReady: true,
      handleNewThread: startThread,
      routeDraftId: null,
      routeThreadRef: null,
    });
    vi.mocked(openCommandPalette).mockClear();
    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );

    await userEvent.click(screen.getByRole("button", { name: "New thread", exact: true }), {
      modifiers: scenario.shift ? ["Shift"] : [],
    });

    if (scenario.picker) {
      expect(openCommandPalette).toHaveBeenCalledExactlyOnceWith({ open: "new-thread-in" });
      expect(startThread).not.toHaveBeenCalled();
    } else {
      expect(openCommandPalette).not.toHaveBeenCalled();
      expect(startThread).toHaveBeenCalledExactlyOnceWith(currentProjectRef);
    }
  });
});

// regression: #41549 a grouped project's folder New thread went to the primary copy
describe("sidebar project folder new thread", () => {
  it("starts in the copy of the viewed thread, as the new-thread shortcut does", async () => {
    using stack = new DisposableStack();
    const previousSettings = getClientSettings();
    stack.defer(() => __setClientSettingsForTests(previousSettings));
    __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, boringSidebarEnabled: true });
    const primary = EnvironmentId.make("local");
    const dev1 = EnvironmentId.make("dev1");
    const repositoryIdentity = {
      canonicalKey: "github.com/acme/demo-repo",
      locator: {
        source: "git-remote" as const,
        remoteName: "origin",
        remoteUrl: "https://github.com/acme/demo-repo.git",
      },
      displayName: "acme/demo-repo",
    };
    const primaryCopy = { ...project("demo-primary"), repositoryIdentity };
    const dev1Copy = {
      ...project("demo-dev1"),
      environmentId: dev1,
      repositoryIdentity,
    };
    vi.mocked(usePrimaryEnvironmentId).mockReturnValue(primary);
    vi.mocked(useConnectedEnvironmentIds).mockReturnValue([primary, dev1]);
    vi.mocked(useProjects).mockReturnValue([primaryCopy, dev1Copy]);
    const dev1Thread = makeThreadFixture({
      environmentId: dev1,
      id: ThreadId.make("dev1-thread"),
      projectId: dev1Copy.id,
      title: "dev1 work",
    });
    vi.mocked(useQuietThreadShells).mockReturnValue([dev1Thread]);
    const threadRef = scopeThreadRef(dev1, dev1Thread.id);
    vi.mocked(useThreadRouteTarget).mockReturnValue({ kind: "server", threadRef });
    const dev1ProjectRef = scopeProjectRef(dev1, dev1Copy.id);
    const startThread = vi.fn().mockResolvedValue(null);
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: dev1Thread,
      defaultProjectRef: dev1ProjectRef,
      defaultProjectFallbackReady: true,
      handleNewThread: startThread,
      routeDraftId: null,
      routeThreadRef: threadRef,
    });

    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );
    await userEvent.click(screen.getByRole("button", { name: "New thread in acme/demo-repo" }));

    expect(startThread).toHaveBeenCalledExactlyOnceWith(dev1ProjectRef);
  });
});

// regression: #38623 unsent drafts are listed above threads but mod+1..9 skipped them
describe("sidebar numbered jumps", () => {
  it("numbers the unsent draft at the top before the threads below it", async () => {
    const initial = useComposerDraftStore.getState();
    using stack = new DisposableStack();
    stack.defer(() => useComposerDraftStore.setState(initial, true));
    const previousSettings = getClientSettings();
    stack.defer(() => __setClientSettingsForTests(previousSettings));
    __setClientSettingsForTests(DEFAULT_CLIENT_SETTINGS);
    using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux x86_64");
    const web = project("web");
    vi.mocked(useProjects).mockReturnValue([web]);
    const thread = threadShell(web.id, 0);
    vi.mocked(useQuietThreadShells).mockReturnValue([thread]);
    const threadRef = scopeThreadRef(thread.environmentId, thread.id);
    vi.mocked(useThreadRouteTarget).mockReturnValue({ kind: "server", threadRef });
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: null,
      defaultProjectRef: null,
      defaultProjectFallbackReady: true,
      handleNewThread: vi.fn(),
      routeDraftId: null,
      routeThreadRef: threadRef,
    });
    const draftId = DraftId.make("unsent-draft");
    initial.setProjectDraftThreadId(scopeProjectRef(web.environmentId, web.id), draftId, {
      threadId: ThreadId.make("unsent-draft-thread"),
      createdAt: "2026-01-02T00:00:00.000Z",
    });
    initial.setPrompt(draftId, "Unsent prompt");

    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );
    const draftRow = screen.getByTestId("sidebar-draft-row");
    await expect.element(draftRow).toBeInTheDocument();
    await expect.element(screen.getByText("Thread 0").first()).toBeInTheDocument();
    await userEvent.keyboard("{Control>}");
    await expect.element(screen.getByText("Ctrl+1")).toBeVisible();
    await expect.element(draftRow.getByText("Ctrl+1")).toBeVisible();
    await expect.element(screen.getByText("Ctrl+2")).toBeVisible();
    await userEvent.keyboard("{/Control}");

    // Previous thread from the open thread steps up to the draft above it.
    await userEvent.keyboard("{Control>}{Shift>}{BracketLeft}{/Shift}{/Control}");
    await vi.waitFor(() =>
      expect(screen.router!.state.location.pathname).toBe(`/draft/${draftId}`),
    );
    await userEvent.keyboard("{Control>}2{/Control}");
    await vi.waitFor(() =>
      expect(screen.router!.state.location.pathname).not.toBe(`/draft/${draftId}`),
    );
    await userEvent.keyboard("{Control>}1{/Control}");
    await vi.waitFor(() =>
      expect(screen.router!.state.location.pathname).toBe(`/draft/${draftId}`),
    );
  });
});

function threadShell(projectId: ProjectId, index: number): EnvironmentThreadShell {
  return makeThreadFixture({
    environmentId: EnvironmentId.make("local"),
    id: ThreadId.make(`thread-${index}`),
    projectId,
    title: `Thread ${index}`,
  });
}

it("drags a project folder above another and persists the visible order as Manual", async () => {
  using cleanup = new DisposableStack();
  const previousSettings = getClientSettings();
  const previousProjectOrder = useUiStateStore.getState().projectOrder;
  cleanup.defer(() => __setClientSettingsForTests(previousSettings));
  cleanup.defer(() => useUiStateStore.setState({ projectOrder: previousProjectOrder }));
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    boringSidebarEnabled: true,
    sidebarProjectSortOrder: "updated_at",
  });
  const first = project("Alpha");
  const eastRiver = project("East River in Miniature");
  vi.mocked(useProjects).mockReturnValue([first, eastRiver]);
  vi.mocked(useQuietThreadShells).mockReturnValue([
    threadShell(first.id, 0),
    threadShell(eastRiver.id, 1),
  ]);

  await using screen = await render(
    <SidebarProvider>
      <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
    </SidebarProvider>,
  );
  const source = screen.getByRole("button", { name: "East River in Miniature", exact: true });
  const target = screen.getByRole("button", { name: "Alpha", exact: true });
  await expect.element(source).toHaveAttribute("draggable", "true");
  expect(
    target.element().compareDocumentPosition(source.element()) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  const dataTransfer = new DataTransfer();
  const clientY = target.element().getBoundingClientRect().top;
  await act(() => {
    source.element().dispatchEvent(new DragEvent("dragstart", { bubbles: true, dataTransfer }));
    target
      .element()
      .dispatchEvent(
        new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer, clientY }),
      );
  });
  await expect.element(target).toHaveAttribute("data-sidebar-folder-order-target", "before");
  await act(() => {
    target
      .element()
      .dispatchEvent(
        new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer, clientY }),
      );
  });
  await expect.element(target).not.toHaveAttribute("data-sidebar-folder-order-target");
  expect(
    source.element().compareDocumentPosition(target.element()) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  expect(getClientSettings().sidebarProjectSortOrder).toBe("manual");
});

it("keeps a folder dropped above a pinned project in Manual order", async () => {
  using cleanup = new DisposableStack();
  const previousSettings = getClientSettings();
  const previousProjectOrder = useUiStateStore.getState().projectOrder;
  cleanup.defer(() => __setClientSettingsForTests(previousSettings));
  cleanup.defer(() => useUiStateStore.setState({ projectOrder: previousProjectOrder }));
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    boringSidebarEnabled: true,
    sidebarProjectSortOrder: "manual",
  });
  useUiStateStore.setState({ projectOrder: [] });
  const pinned = { ...project("Pinned project"), pinnedAt: "2026-01-01T00:00:00.000Z" };
  const eastRiver = project("East River in Miniature");
  vi.mocked(useProjects).mockReturnValue([pinned, eastRiver]);
  vi.mocked(useQuietThreadShells).mockReturnValue([threadShell(eastRiver.id, 1)]);

  await using screen = await render(
    <SidebarProvider>
      <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
    </SidebarProvider>,
  );
  const source = screen.getByRole("button", { name: "East River in Miniature", exact: true });
  const target = screen.getByRole("button", { name: "Pinned project", exact: true });
  expect(
    target.element().compareDocumentPosition(source.element()) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  await userEvent.dragAndDrop(source, target, { targetPosition: { x: 20, y: 5 } });
  expect(
    source.element().compareDocumentPosition(target.element()) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();

  await expect
    .element(
      page
        .getByRole("status")
        .filter({ hasText: "Moved East River in Miniature above Pinned project." }),
    )
    .toBeInTheDocument();
  window.dispatchEvent(new Event("beforeunload"));
  const saved = JSON.parse(window.localStorage.getItem(PERSISTED_STATE_KEY) ?? "{}");
  expect(saved.projectOrder).toEqual([
    expect.stringContaining(eastRiver.workspaceRoot),
    expect.stringContaining(pinned.workspaceRoot),
  ]);
  const show = vi.fn().mockResolvedValue("move-down");
  const previousApi = readLocalApi();
  vi.mocked(readLocalApi).mockReturnValue({ contextMenu: { show } } as unknown as LocalApi);
  cleanup.defer(() => vi.mocked(readLocalApi).mockReturnValue(previousApi));
  await act(() => (source.element() as HTMLButtonElement).focus());
  await userEvent.keyboard("{Shift>}{F10}{/Shift}");
  expect(show).toHaveBeenCalledWith(
    expect.arrayContaining([
      expect.objectContaining({ id: "move-up", disabled: true }),
      expect.objectContaining({ id: "move-down", disabled: false }),
    ]),
    expect.anything(),
    "keyboard",
  );
  await expect
    .element(
      page
        .getByRole("status")
        .filter({ hasText: "Moved East River in Miniature below Pinned project." }),
    )
    .toBeInTheDocument();
  await expect.element(source).toHaveFocus();
});

it("interleaves a project with personal folders and restores the mixed order", async () => {
  using cleanup = new DisposableStack();
  const previousSettings = getClientSettings();
  const previousOrder = useUiStateStore.getState().sidebarFolderOrder;
  cleanup.defer(() => __setClientSettingsForTests(previousSettings));
  cleanup.defer(() => useUiStateStore.setState({ sidebarFolderOrder: previousOrder }));
  __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, boringSidebarEnabled: true });
  useUiStateStore.setState({ sidebarFolderOrder: [] });

  const general = project("General");
  vi.mocked(useProjects).mockReturnValue([general]);
  vi.mocked(useQuietThreadShells).mockReturnValue([threadShell(general.id, 0)]);
  const { useThreadFolders: useActualThreadFolders } = await vi.importActual<
    typeof import("../hooks/useThreadFolders")
  >("../hooks/useThreadFolders");

  await vi.mocked(useThreadFolders).withImplementation(
    () => ({
      ...useActualThreadFolders(),
      available: true,
      folders: [
        { id: "one", name: "First folder" },
        { id: "two", name: "Second folder" },
      ],
    }),
    async () => {
      const sidebar = (
        <SidebarProvider>
          <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
        </SidebarProvider>
      );
      const assertOrder = (screen: Awaited<ReturnType<typeof render>>) => {
        const headers = ["First folder", "General", "Second folder"].map((name) =>
          screen.getByRole("button", { name, exact: true }).element(),
        );
        for (const [index, header] of headers.slice(1).entries()) {
          expect(
            headers[index]!.compareDocumentPosition(header) & Node.DOCUMENT_POSITION_FOLLOWING,
          ).toBeTruthy();
        }
      };
      {
        await using screen = await render(sidebar);
        const source = screen.getByRole("button", { name: "General", exact: true });
        const target = screen.getByRole("button", { name: "Second folder", exact: true });
        const dataTransfer = new DataTransfer();
        await act(() => {
          source
            .element()
            .dispatchEvent(new DragEvent("dragstart", { bubbles: true, dataTransfer }));
          target.element().dispatchEvent(
            new DragEvent("drop", {
              bubbles: true,
              cancelable: true,
              clientY: target.element().getBoundingClientRect().top,
              dataTransfer,
            }),
          );
        });
        assertOrder(screen);
        persistState(useUiStateStore.getState());
      }
      const persisted = parsePersistedState(
        JSON.parse(localStorage.getItem(PERSISTED_STATE_KEY) ?? "{}"),
      );
      useUiStateStore.setState({ sidebarFolderOrder: persisted.sidebarFolderOrder });
      await using screen = await render(sidebar);
      await expect
        .element(screen.getByRole("button", { name: "General", exact: true }))
        .toBeVisible();
      assertOrder(screen);
    },
  );
});

it("keeps pinned cards to one line without the project label", async () => {
  const style = document.createElement("style");
  style.textContent = appCss;
  document.head.append(style);
  using cleanup = new DisposableStack();
  cleanup.defer(() => style.remove());
  const activeProject = project("Pinned project");
  const pinned = { ...threadShell(activeProject.id, 20), pinnedAt: "2026-01-01T00:00:00Z" };
  const active = threadShell(activeProject.id, 21);
  const threadRef = scopeThreadRef(activeProject.environmentId, pinned.id);
  vi.mocked(useProjects).mockReturnValue([activeProject]);
  vi.mocked(useQuietThreadShells).mockReturnValue([pinned, active]);
  vi.mocked(useThreadRouteTarget).mockReturnValue({ kind: "server", threadRef });
  vi.mocked(useHandleNewThread).mockReturnValue({
    activeDraftThread: null,
    activeThread: null,
    defaultProjectRef: scopeProjectRef(activeProject.environmentId, activeProject.id),
    defaultProjectFallbackReady: true,
    handleNewThread: vi.fn().mockResolvedValue(null),
    routeDraftId: null,
    routeThreadRef: threadRef,
  });
  await using screen = await render(
    <SidebarProvider>
      <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
    </SidebarProvider>,
  );
  const pinnedRow = screen.getByRole("button", { name: /^Thread 20/ });
  const activeRow = screen.getByRole("button", { name: /^Thread 21/ });
  await expect.element(pinnedRow.getByText("Thread 20", { exact: true })).toBeVisible();
  await expect
    .element(pinnedRow.getByText(activeProject.title, { exact: true }))
    .not.toBeInTheDocument();
  expect(pinnedRow.element().querySelector("svg.lucide-pin")).not.toBeNull();
  expect(pinnedRow.element().getBoundingClientRect().height).toBeLessThan(
    activeRow.element().getBoundingClientRect().height,
  );
});

it("distinguishes ordinary forks from continuations", async () => {
  const activeProject = project("lineage");
  const source = threadShell(activeProject.id, 0);
  const fork = threadShell(activeProject.id, 1);
  const continuation = threadShell(activeProject.id, 2);
  const lineage = {
    parentThreadId: source.id,
    rootThreadId: source.id,
    relationshipToParent: "fork" as const,
  };
  const threadRef = scopeThreadRef(activeProject.environmentId, source.id);
  vi.mocked(useProjects).mockReturnValue([activeProject]);
  vi.mocked(useQuietThreadShells).mockReturnValue([
    source,
    { ...fork, lineage },
    { ...continuation, lineage: { ...lineage, continuation: true } },
  ]);
  vi.mocked(useThreadRouteTarget).mockReturnValue({ kind: "server", threadRef });
  vi.mocked(useHandleNewThread).mockReturnValue({
    activeDraftThread: null,
    activeThread: null,
    defaultProjectRef: scopeProjectRef(activeProject.environmentId, activeProject.id),
    defaultProjectFallbackReady: true,
    handleNewThread: vi.fn().mockResolvedValue(null),
    routeDraftId: null,
    routeThreadRef: threadRef,
  });
  await using screen = await render(
    <SidebarProvider>
      <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
    </SidebarProvider>,
  );

  for (const [title, accessibleTitle, icon] of [
    [fork.title, "Forked thread: Thread 1", "git-fork"],
    [continuation.title, "Continued thread: Thread 2", "forward"],
  ] as const) {
    const row = screen.getByRole("button", { name: new RegExp(accessibleTitle) });
    await expect.element(row.getByText(title, { exact: true })).toBeVisible();
    const marker = row.element().querySelector<SVGElement>(`svg.lucide-${icon}`);
    await expect.element(marker).toBeVisible();
  }
  const sourceRow = screen.getByRole("button", { name: /^Thread 0/ });
  await expect.element(sourceRow).toBeVisible();
  expect(sourceRow.element().querySelector("svg.lucide-forward")).toBeNull();
});

describe("sidebar render isolation", () => {
  // regression: #33100 Cmd+J re-rendered every sidebar row, which took hundreds of ms with many threads
  it("does not re-render thread rows when a quick Mod shortcut opens and focuses the terminal", async () => {
    using stack = new DisposableStack();
    const activeProject = project("active");
    const threads = Array.from({ length: 5 }, (_, index) => threadShell(activeProject.id, index));
    const routeThreadRef: ScopedThreadRef = {
      environmentId: activeProject.environmentId,
      threadId: threads[0]!.id,
    };
    threads.unshift(threadShell(activeProject.id, 100));
    // A real wall-clock minute tick mid-test re-renders every row and reads as a leak.
    vi.mocked(useNowMinute).mockReturnValue("2026-01-01T00:00");
    vi.mocked(useProjects).mockReturnValue([activeProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue(threads);
    vi.mocked(useThreadRouteTarget).mockReturnValue({ kind: "server", threadRef: routeThreadRef });
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: null,
      defaultProjectRef: {
        environmentId: activeProject.environmentId,
        projectId: activeProject.id,
      },
      defaultProjectFallbackReady: true,
      handleNewThread: vi.fn().mockResolvedValue(null),
      routeDraftId: null,
      routeThreadRef,
    });
    const terminal = document.createElement("div");
    terminal.dataset.terminalOwner = "drawer";
    const terminalInput = document.createElement("textarea");
    terminal.append(terminalInput);
    document.body.append(terminal);
    stack.defer(() => terminal.remove());
    stack.defer(() => useTerminalUiStateStore.getState().setTerminalOpen(routeThreadRef, false));
    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );
    await expect.element(screen.getByText("Thread 4").first()).toBeInTheDocument();
    const rowRenders = () => vi.mocked(SortableThreadRow).mock.calls.length;

    using _timers = fakeTimers();
    const modifier = isMacPlatform(navigator.platform) ? "Meta" : "Control";
    const beforeShortcut = rowRenders();
    await userEvent.keyboard(`{${modifier}>}`);
    await act(() => useTerminalUiStateStore.getState().setTerminalOpen(routeThreadRef, true));
    await act(() => terminalInput.focus());
    await userEvent.keyboard(`{/${modifier}}`);
    await act(() => terminalInput.blur());
    expect(
      rowRenders() - beforeShortcut,
      "thread rows re-rendered while opening the terminal with a quick Mod shortcut",
    ).toBe(0);

    const jumpLabelsSince = (start: number) =>
      vi
        .mocked(SortableThreadRow)
        .mock.calls.slice(start)
        .map(([props]) => props.jumpLabel)
        .filter((label) => label !== null);
    const beforeHold = rowRenders();
    await userEvent.keyboard(`{${modifier}>}`);
    await act(() => vi.advanceTimersByTime(THREAD_JUMP_HINT_SHOW_DELAY_MS));
    expect(jumpLabelsSince(beforeHold), "holding Mod showed no jump hints").toHaveLength(2);
    const beforeRelease = rowRenders();
    await userEvent.keyboard(`{/${modifier}}`);
    expect(rowRenders()).toBeGreaterThan(beforeRelease);
    expect(jumpLabelsSince(beforeRelease)).toEqual([]);
  });
});

describe("sidebar thread rename", () => {
  // regression: #35151 an untouched rename wrote back the title it opened with over a newer one
  it.each(["{Enter}", "{Tab}"])(
    "ending an untouched rename with %s keeps a title that arrived while it was open",
    async (finish) => {
      const activeProject = project("active");
      const routeThreadRef: ScopedThreadRef = {
        environmentId: activeProject.environmentId,
        threadId: ThreadId.make("thread-0"),
      };
      const shellTitled = (title: string) => ({ ...threadShell(activeProject.id, 0), title });
      const updateMetadata = vi.fn().mockResolvedValue({ _tag: "Success" });
      vi.mocked(useOrchestrationCommand).mockReturnValue(updateMetadata);
      vi.mocked(readEnvironmentScope).mockReturnValue(true);
      vi.mocked(useEnvironmentScope).mockReturnValue(true);
      vi.mocked(useProjects).mockReturnValue([activeProject]);
      vi.mocked(useQuietThreadShells).mockReturnValue([shellTitled("Fix the login redirect")]);
      vi.mocked(useThreadRouteTarget).mockReturnValue({
        kind: "server",
        threadRef: routeThreadRef,
      });
      vi.mocked(useHandleNewThread).mockReturnValue({
        activeDraftThread: null,
        activeThread: null,
        defaultProjectRef: {
          environmentId: activeProject.environmentId,
          projectId: activeProject.id,
        },
        defaultProjectFallbackReady: true,
        handleNewThread: vi.fn().mockResolvedValue(null),
        routeDraftId: null,
        routeThreadRef,
      });
      const tree = () => (
        <SidebarProvider>
          <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
        </SidebarProvider>
      );
      await using screen = await render(tree());
      await userEvent.dblClick(screen.getByText("Fix the login redirect").first());
      const input = screen.getByRole("textbox", { name: "Thread title" });
      await expect.element(input).toHaveValue("Fix the login redirect");

      vi.mocked(useQuietThreadShells).mockReturnValue([shellTitled("Generated title")]);
      await screen.rerender(tree());
      await userEvent.keyboard(finish);

      await expect.element(input).not.toBeInTheDocument();
      expect(updateMetadata).not.toHaveBeenCalled();
    },
  );
});

describe("sidebar thread click", () => {
  // regression: #40715 macOS counts quick clicks on different rows, so the next row got detail 2 and was ignored
  it("opens another thread when the click arrives with a double-click count", async () => {
    const activeProject = project("active");
    const threads = [threadShell(activeProject.id, 0), threadShell(activeProject.id, 1)];
    const routeThreadRef: ScopedThreadRef = {
      environmentId: activeProject.environmentId,
      threadId: threads[0]!.id,
    };
    vi.mocked(useProjects).mockReturnValue([activeProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue(threads);
    vi.mocked(useThreadRouteTarget).mockReturnValue({ kind: "server", threadRef: routeThreadRef });
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: null,
      defaultProjectRef: {
        environmentId: activeProject.environmentId,
        projectId: activeProject.id,
      },
      defaultProjectFallbackReady: true,
      handleNewThread: vi.fn().mockResolvedValue(null),
      routeDraftId: null,
      routeThreadRef,
    });
    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
      { router: "/local/thread-0" },
    );
    const navigate = vi.spyOn(screen.router!, "navigate").mockResolvedValue(undefined);

    const openRow = screen.getByText("Thread 0").first().element();
    await act(() => {
      openRow.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true, detail: 2 }),
      );
    });
    expect(navigate).not.toHaveBeenCalled();

    const row = screen.getByText("Thread 1").first().element();
    await act(() => {
      row.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 2 }));
    });

    expect(navigate).toHaveBeenCalledWith(
      expect.objectContaining({ params: expect.objectContaining({ threadId: "thread-1" }) }),
    );
  });
});

it("cycles in both directions without a popup and leaves a dialog in control", async () => {
  const activeProject = project("cycle");
  const threads = [threadShell(activeProject.id, 0), threadShell(activeProject.id, 1)];
  const routeThreadRef = scopeThreadRef(threads[0]!.environmentId, threads[0]!.id);
  vi.mocked(useProjects).mockReturnValue([activeProject]);
  vi.mocked(useQuietThreadShells).mockReturnValue(threads);
  vi.mocked(useThreadRouteTarget).mockReturnValue({ kind: "server", threadRef: routeThreadRef });
  vi.mocked(useHandleNewThread).mockReturnValue({
    activeDraftThread: null,
    activeThread: null,
    defaultProjectRef: null,
    defaultProjectFallbackReady: true,
    handleNewThread: vi.fn().mockResolvedValue(null),
    routeDraftId: null,
    routeThreadRef,
  });
  await using screen = await render(
    <SidebarProvider>
      <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
    </SidebarProvider>,
    { router: "/local/thread-0" },
  );
  using navigate = vi.spyOn(screen.router!, "navigate").mockResolvedValue(undefined);

  const pressTab = (shiftKey: boolean, consumed = true) =>
    act(() => {
      // Chrome reserves Ctrl+Tab for browser tabs; Electron delivers it to the page.
      const event = new KeyboardEvent("keydown", {
        key: "Tab",
        ctrlKey: true,
        shiftKey,
        cancelable: true,
      });
      window.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(consumed);
    });
  await pressTab(false);
  await expect
    .element(page.getByRole("status").filter({ hasText: "Thread 1," }))
    .not.toBeInTheDocument();
  expect(navigate).toHaveBeenLastCalledWith(
    expect.objectContaining({ params: expect.objectContaining({ threadId: "thread-1" }) }),
  );

  await pressTab(true);
  await expect
    .element(page.getByRole("status").filter({ hasText: "Thread 0," }))
    .not.toBeInTheDocument();
  expect(navigate).toHaveBeenLastCalledWith(
    expect.objectContaining({ params: expect.objectContaining({ threadId: "thread-0" }) }),
  );

  const modal = document.createElement("div");
  modal.setAttribute("role", "dialog");
  modal.setAttribute("aria-modal", "true");
  document.body.append(modal);
  using _dialog = { [Symbol.dispose]: () => modal.remove() };
  await pressTab(false, false);
  await pressTab(true, false);
  expect(navigate).toHaveBeenCalledTimes(2);
  modal.remove();
  await pressTab(false);
  expect(navigate).toHaveBeenCalledTimes(3);
});

it("archives idle selections and leaves a running selection available after one grouped undo", async () => {
  using stack = new DisposableStack();
  const previousSettings = getClientSettings();
  stack.defer(() => __setClientSettingsForTests(previousSettings));
  const selection = useThreadSelectionStore.getState();
  stack.defer(selection.clearSelection);
  __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, confirmThreadArchive: false });
  const activeProject = project("archive-selected");
  const first = threadShell(activeProject.id, 0);
  const second = threadShell(activeProject.id, 1);
  const running = {
    ...threadShell(activeProject.id, 2),
    runtime: {
      status: "running" as const,
      activeRunId: RunId.make("running"),
      providerInstanceId: ProviderInstanceId.make("codex"),
      providerName: "Codex",
      lastError: null,
      updatedAt: "2026-01-01T00:00:00.000Z",
    },
  };
  const threads = [first, second, running];
  const action = vi.fn().mockResolvedValue({ _tag: "Success", value: undefined });

  vi.mocked(useOrchestrationCommand).mockReturnValue(action);
  vi.mocked(readEnvironmentScope).mockReturnValue(true);
  vi.mocked(useEnvironmentScope).mockReturnValue(true);
  vi.mocked(readLocalApi).mockReturnValue({} as LocalApi);
  vi.mocked(useProjects).mockReturnValue([activeProject]);
  vi.mocked(useQuietThreadShells).mockReturnValue(threads);
  vi.mocked(readThreadShell).mockImplementation(
    (ref) => threads.find((thread) => thread.id === ref.threadId) ?? null,
  );
  stack.defer(() => vi.mocked(readThreadShell).mockRestore());
  vi.mocked(useThreadRouteTarget).mockReturnValue(null);
  vi.mocked(useHandleNewThread).mockReturnValue({
    activeDraftThread: null,
    activeThread: null,
    defaultProjectRef: null,
    defaultProjectFallbackReady: true,
    handleNewThread: vi.fn().mockResolvedValue(null),
    routeDraftId: null,
    routeThreadRef: null,
  });
  await using screen = await render(
    <SidebarProvider>
      <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
    </SidebarProvider>,
  );

  const keys = threads.map((thread) =>
    scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)),
  );
  await act(() => {
    for (const key of keys) selection.toggleThread(key);
  });
  await userEvent.click(screen.getByRole("button", { name: "Archive 2" }));
  await vi.waitFor(() => {
    expect([...useThreadSelectionStore.getState().selectedThreadKeys]).toEqual([keys[2]]);
    expect(useThreadUndoNotice.getState().notice?.count).toBe(2);
  });
  expect(action.mock.calls.map(([call]) => call.input.threadId)).toEqual([first.id, second.id]);

  await act(async () => {
    await useThreadUndoNotice.getState().notice?.undo();
  });
  expect(action).toHaveBeenCalledTimes(4);
});

describe("sidebar hover actions", () => {
  it("offers regenerate title and archive on an active thread", async () => {
    using stack = new DisposableStack();
    const previousSettings = getClientSettings();
    stack.defer(() => __setClientSettingsForTests(previousSettings));
    __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, boringSidebarEnabled: true });
    const style = document.createElement("style");
    style.textContent = appCss;
    document.head.append(style);
    stack.defer(() => style.remove());
    const activeProject = project("hover-actions");
    const thread = threadShell(activeProject.id, 0);
    const threadRef = { environmentId: activeProject.environmentId, threadId: thread.id };
    const previousConfigs = vi.mocked(useServerConfigs).getMockImplementation();
    const action = vi.fn().mockResolvedValue({ _tag: "Success", value: undefined });
    vi.mocked(useOrchestrationCommand).mockReturnValue(action);
    vi.mocked(readEnvironmentScope).mockReturnValue(true);
    vi.mocked(useEnvironmentScope).mockReturnValue(true);
    vi.mocked(useProjects).mockReturnValue([activeProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue([thread]);
    vi.mocked(useServerConfigs).mockReturnValue(
      new Map([[activeProject.environmentId, {} as EnvironmentServerConfig]]),
    );
    vi.mocked(useThreadRouteTarget).mockReturnValue({ kind: "server", threadRef });
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: null,
      defaultProjectRef: {
        environmentId: activeProject.environmentId,
        projectId: activeProject.id,
      },
      defaultProjectFallbackReady: true,
      handleNewThread: vi.fn().mockResolvedValue(null),
      routeDraftId: null,
      routeThreadRef: threadRef,
    });
    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );
    const regenerate = screen.getByRole("button", { name: "Regenerate title" });
    const archive = screen.getByRole("button", { name: "Archive thread" });
    await expect.element(regenerate).toBeInTheDocument();
    await expect.element(archive).toBeInTheDocument();
    expect(
      regenerate.element().compareDocumentPosition(archive.element()) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    const title = screen.getByText("Thread 0").first();
    const titleViewport = title.element().closest("[data-sidebar-title]")!;
    const idleTitleRight = titleViewport.getBoundingClientRect().right;
    expect(getComputedStyle(regenerate.element().parentElement!).position).toBe("absolute");

    await userEvent.hover(title);
    expect(getComputedStyle(regenerate.element().parentElement!).position).toBe("relative");
    expect(titleViewport.getBoundingClientRect().right).toBeLessThan(idleTitleRight);
    expect(getComputedStyle(regenerate.element().parentElement!).backgroundColor).toBe(
      "rgba(0, 0, 0, 0)",
    );
    await userEvent.click(regenerate);
    await vi.waitFor(() =>
      expect(action).toHaveBeenCalledWith(
        expect.objectContaining({ input: { threadId: thread.id } }),
      ),
    );
    if (previousConfigs) vi.mocked(useServerConfigs).mockImplementation(previousConfigs);
    else vi.mocked(useServerConfigs).mockReset();
  });

  it("previews the new title on hover and swaps it in on click", async () => {
    using stack = new DisposableStack();
    const previousSettings = getClientSettings();
    stack.defer(() => __setClientSettingsForTests(previousSettings));
    __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, boringSidebarEnabled: true });
    const style = document.createElement("style");
    style.textContent = appCss;
    document.head.append(style);
    stack.defer(() => style.remove());
    const activeProject = project("title-preview");
    const thread = threadShell(activeProject.id, 0);
    const threadRef = { environmentId: activeProject.environmentId, threadId: thread.id };
    const previousConfigs = vi.mocked(useServerConfigs).getMockImplementation();
    const action = vi.fn().mockResolvedValue({ _tag: "Success", value: undefined });
    vi.mocked(useOrchestrationCommand).mockReturnValue(action);
    vi.mocked(readEnvironmentScope).mockReturnValue(true);
    vi.mocked(useEnvironmentScope).mockReturnValue(true);
    vi.mocked(useProjects).mockReturnValue([activeProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue([thread]);
    vi.mocked(useServerConfigs).mockReturnValue(
      new Map([[activeProject.environmentId, {} as EnvironmentServerConfig]]),
    );
    vi.mocked(useThreadRouteTarget).mockReturnValue({ kind: "server", threadRef });
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: null,
      defaultProjectRef: {
        environmentId: activeProject.environmentId,
        projectId: activeProject.id,
      },
      defaultProjectFallbackReady: true,
      handleNewThread: vi.fn().mockResolvedValue(null),
      routeDraftId: null,
      routeThreadRef: threadRef,
    });
    vi.mocked(readEnvironment).mockReturnValue({
      serverConfig: { environment: { capabilities: { titleSuggestion: true } } },
    } as unknown as ReturnType<typeof readEnvironment>);
    stack.defer(() => vi.mocked(readEnvironment).mockReset());
    vi.mocked(runAtomCommand).mockResolvedValue({
      _tag: "Success",
      value: { title: "Fresh name" },
    } as never);
    stack.defer(() => vi.mocked(runAtomCommand).mockReset());
    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );
    const regenerate = screen.getByRole("button", { name: "Regenerate title" });
    await userEvent.hover(screen.getByText("Thread 0").first());
    expect(runAtomCommand).not.toHaveBeenCalled();
    await userEvent.hover(regenerate);
    await expect.element(page.getByText("Rename to: Fresh name")).toBeVisible();
    expect(action).not.toHaveBeenCalled();
    await userEvent.click(regenerate);
    await vi.waitFor(() =>
      expect(action).toHaveBeenCalledWith(
        expect.objectContaining({
          input: { threadId: thread.id, title: "Fresh name", titleGenerated: true },
        }),
      ),
    );
    expect(runAtomCommand).toHaveBeenCalledTimes(1);
    if (previousConfigs) vi.mocked(useServerConfigs).mockImplementation(previousConfigs);
    else vi.mocked(useServerConfigs).mockReset();
  });
});

describe("sidebar thread menu", () => {
  it("tells the menu whether the keyboard opened it", async () => {
    const activeProject = project("active");
    const thread = threadShell(activeProject.id, 0);
    const threadRef = { environmentId: activeProject.environmentId, threadId: thread.id };
    const show = vi.fn().mockResolvedValue(null);
    vi.mocked(readLocalApi).mockReturnValue({ contextMenu: { show } } as unknown as LocalApi);
    vi.mocked(useProjects).mockReturnValue([activeProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue([thread]);
    vi.mocked(useThreadRouteTarget).mockReturnValue({ kind: "server", threadRef });
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: null,
      defaultProjectRef: {
        environmentId: activeProject.environmentId,
        projectId: activeProject.id,
      },
      defaultProjectFallbackReady: true,
      handleNewThread: vi.fn().mockResolvedValue(null),
      routeDraftId: null,
      routeThreadRef: threadRef,
    });
    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );
    const row = screen.getByText("Thread 0").first();
    await expect.element(row).toBeInTheDocument();
    row.element().closest<HTMLElement>("[data-sidebar-row]")!.focus();
    await userEvent.keyboard("{Shift>}{F10}{/Shift}");
    await vi.waitFor(() => expect(show).toHaveBeenCalledTimes(1));
    expect(show.mock.lastCall?.[2]).toBe("keyboard");
    await userEvent.click(row, { button: "right" });
    await vi.waitFor(() => expect(show).toHaveBeenCalledTimes(2));
    expect(show.mock.lastCall?.[2]).toBe("mouse");
  });
});

function MobileSheetProbe() {
  const { openMobile, setOpenMobile } = useSidebar();
  return (
    <button type="button" onClick={() => setOpenMobile(true)}>
      {openMobile ? "Sheet open" : "Sheet closed"}
    </button>
  );
}

async function usePhoneViewport() {
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  await page.viewport(390, 844);
  return { [Symbol.asyncDispose]: () => page.viewport(viewport.width, viewport.height) };
}

describe("sidebar thread menu on a phone", () => {
  it("closes the sheet when New thread on branch starts the thread", async () => {
    await using _viewport = await usePhoneViewport();
    const activeProject = project("active");
    const thread = makeThreadFixture({
      environmentId: EnvironmentId.make("local"),
      id: ThreadId.make("thread-branch"),
      projectId: activeProject.id,
      title: "Branch thread",
      branch: "feature/login",
    });
    const threadRef = { environmentId: activeProject.environmentId, threadId: thread.id };
    const show = vi.fn().mockResolvedValue("new-thread-on-branch");
    const startThread = vi.fn().mockResolvedValue(null);
    vi.mocked(readLocalApi).mockReturnValue({ contextMenu: { show } } as unknown as LocalApi);
    vi.mocked(useProjects).mockReturnValue([activeProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue([thread]);
    vi.mocked(useThreadRouteTarget).mockReturnValue({ kind: "server", threadRef });
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: null,
      defaultProjectRef: {
        environmentId: activeProject.environmentId,
        projectId: activeProject.id,
      },
      defaultProjectFallbackReady: true,
      handleNewThread: startThread,
      routeDraftId: null,
      routeThreadRef: threadRef,
    });
    await using screen = await render(
      <SidebarProvider>
        <MobileSheetProbe />
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Sheet closed" }));
    await expect.element(screen.getByRole("button", { name: "Sheet open" })).toBeInTheDocument();
    await userEvent.click(screen.getByText("Branch thread").first(), { button: "right" });
    await vi.waitFor(() => expect(startThread).toHaveBeenCalledTimes(1));
    expect(startThread.mock.lastCall?.[1]).toMatchObject({ branch: "feature/login" });
    await expect.element(screen.getByRole("button", { name: "Sheet closed" })).toBeInTheDocument();
  });

  it("closes the sheet when Add project opens the picker, as New thread does", async () => {
    await using _viewport = await usePhoneViewport();
    vi.mocked(useProjects).mockReturnValue([]);
    vi.mocked(useQuietThreadShells).mockReturnValue([]);
    vi.mocked(useThreadRouteTarget).mockReturnValue(null);
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: null,
      defaultProjectRef: null,
      defaultProjectFallbackReady: true,
      handleNewThread: vi.fn().mockResolvedValue(null),
      routeDraftId: null,
      routeThreadRef: null,
    });
    vi.mocked(openCommandPalette).mockClear();
    await using screen = await render(
      <SidebarProvider>
        <MobileSheetProbe />
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Sheet closed" }));
    await userEvent.click(screen.getByRole("button", { name: "Add project" }));
    expect(openCommandPalette).toHaveBeenCalledExactlyOnceWith({ open: "add-project" });
    await expect.element(screen.getByRole("button", { name: "Sheet closed" })).toBeInTheDocument();
  });
});

describe("sidebar selection menu", () => {
  it("counts only the selected threads Settle will settle", async () => {
    const activeProject = project("active");
    const activeThread = threadShell(activeProject.id, 0);
    const settledThread = makeThreadFixture({
      environmentId: activeProject.environmentId,
      projectId: activeProject.id,
      id: ThreadId.make("thread-1"),
      title: "Thread 1",
      settledOverride: "settled",
      settledAt: "2026-01-01T00:00:00.000Z",
    });
    const settledRef = { environmentId: activeProject.environmentId, threadId: settledThread.id };
    const show = vi.fn().mockResolvedValue(null);
    vi.mocked(readLocalApi).mockReturnValue({ contextMenu: { show } } as unknown as LocalApi);
    vi.mocked(useProjects).mockReturnValue([activeProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue([activeThread, settledThread]);
    vi.mocked(useThreadRouteTarget).mockReturnValue({ kind: "server", threadRef: settledRef });
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: null,
      defaultProjectRef: {
        environmentId: activeProject.environmentId,
        projectId: activeProject.id,
      },
      defaultProjectFallbackReady: true,
      handleNewThread: vi.fn().mockResolvedValue(null),
      routeDraftId: null,
      routeThreadRef: settledRef,
    });
    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );
    await expect.element(screen.getByText("Thread 1").first()).toBeInTheDocument();
    const selection = useThreadSelectionStore.getState();
    selection.clearSelection();
    selection.toggleThread(
      scopedThreadKey(scopeThreadRef(activeProject.environmentId, activeThread.id)),
    );
    selection.toggleThread(scopedThreadKey(settledRef));
    await userEvent.click(screen.getByText("Thread 0").first(), { button: "right" });
    await vi.waitFor(() => expect(show).toHaveBeenCalledTimes(1));
    const settleItem = show.mock.lastCall?.[0].find((item: { id: string }) => item.id === "settle");
    expect(settleItem?.label).toBe("Settle (1)");
    selection.clearSelection();
  });
});

describe("sidebar settled pagination", () => {
  it("keeps the viewport in place when showing more settled threads", async () => {
    using stack = new DisposableStack();
    const style = document.createElement("style");
    style.textContent = appCss;
    document.head.append(style);
    stack.defer(() => style.remove());
    const focusController = createWorkspaceFocusController(document);
    stack.defer(() => focusController.dispose());
    let loading = false;
    const originalShelf = vi.mocked(shelfHooks.useOlderSettledShelf).getMockImplementation()!;
    using _shelf = vi.spyOn(shelfHooks, "useOlderSettledShelf").mockImplementation((input) => ({
      ...originalShelf(input),
      loading,
      retry: () => {
        loading = true;
      },
    }));
    const activeProject = project("active");
    const threads = Array.from({ length: 70 }, (_, index) =>
      makeThreadFixture({
        environmentId: activeProject.environmentId,
        projectId: activeProject.id,
        id: ThreadId.make(`settled-${index}`),
        title: `Settled thread ${index}`,
        settledOverride: "settled",
        settledAt: "2026-01-01T00:00:00.000Z",
      }),
    );
    threads.unshift(threadShell(activeProject.id, 100));
    vi.mocked(useProjects).mockReturnValue([activeProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue(threads);
    vi.mocked(useThreadRouteTarget).mockReturnValue({
      kind: "server",
      threadRef: { environmentId: activeProject.environmentId, threadId: threads[0]!.id },
    });
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: null,
      defaultProjectRef: {
        environmentId: activeProject.environmentId,
        projectId: activeProject.id,
      },
      defaultProjectFallbackReady: true,
      handleNewThread: vi.fn().mockResolvedValue(null),
      routeDraftId: null,
      routeThreadRef: { environmentId: activeProject.environmentId, threadId: threads[0]!.id },
    });
    vi.mocked(useServerConfigs).mockReturnValue(
      new Map([
        [
          activeProject.environmentId,
          {
            scratchWorkspaceRoot: null,
            shellThreadFamilies: false,
          } as unknown as EnvironmentServerConfig,
        ],
      ]),
    );
    await using screen = await render(
      <SidebarProvider
        {...workspaceAreaProps("sidebar", 0, "Threads")}
        style={{ height: 400, minHeight: 400 }}
      >
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );
    const shelf = screen.container.querySelector<HTMLElement>(
      '[data-sidebar-row="shelf:settled"]',
    )!;
    if (shelf.getAttribute("aria-expanded") === "false") await act(() => shelf.click());
    const more = screen.getByRole("button", { name: "Show 25 more", exact: true });
    await expect.element(more).toBeInTheDocument();
    const moreButton = more.element() as HTMLButtonElement;
    const viewport = moreButton.closest<HTMLElement>('[data-slot="scroll-area-viewport"]')!;
    viewport.style.height = "300px";
    viewport.style.maxHeight = "300px";
    moreButton.scrollIntoView({ block: "nearest" });
    const before = viewport.scrollTop;
    expect(before).toBeGreaterThan(0);
    moreButton.focus({ preventScroll: true });
    await act(() => moreButton.click());
    await expect
      .element(screen.getByRole("button", { name: "Loading", exact: true }))
      .toBeInTheDocument();
    await expect
      .element(screen.getByRole("button", { name: "Loading", exact: true }))
      .toHaveFocus();
    expect(viewport.scrollTop).toBe(before);
    const loadedRows = screen.container.querySelectorAll("[data-thread-item]").length;
    await act(() => moreButton.click());
    expect(screen.container.querySelectorAll("[data-thread-item]")).toHaveLength(loadedRows);
  });
});
