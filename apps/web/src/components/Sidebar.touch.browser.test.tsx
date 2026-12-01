import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  DEFAULT_CLIENT_SETTINGS,
  EnvironmentId,
  type LocalApi,
  ProjectId,
  ThreadId,
} from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { act, fakeTimers, render } from "../../test/render";
import { makeThreadFixture } from "../test-fixtures";
import { useHandleNewThread } from "../hooks/useHandleNewThread";
import { __setClientSettingsForTests, getClientSettings } from "../hooks/useSettings";
import * as ThreadActions from "../hooks/useThreadActions";
import { useThreadFolders } from "../hooks/useThreadFolders";
import { useThreadRouteTarget } from "../hooks/useThreadRouteTarget";
import { useProjects, useQuietThreadShells, useServerConfigs } from "../state/entities";
import { useConnectedEnvironmentIds } from "../state/environments";
import { readEnvironmentScope, useEnvironmentScope } from "../state/session";
import { readLocalApi } from "../localApi";
import type { Project } from "../types";
import Sidebar from "./Sidebar";
import { SidebarProvider } from "./ui/sidebar";

vi.mock("../state/entities", { spy: true });
vi.mock("../state/environments", { spy: true });
vi.mock("../hooks/useHandleNewThread", { spy: true });
vi.mock("../hooks/useThreadActions", { spy: true });
vi.mock("../hooks/useThreadFolders", { spy: true });
vi.mock("../hooks/useThreadRouteTarget", { spy: true });
vi.mock("../state/session", { spy: true });
vi.mock("../localApi", { spy: true });
vi.mock("./sidebar/SidebarChrome", () => ({
  SidebarChromeHeader: () => null,
  SidebarChromeFooter: () => null,
}));

const local = EnvironmentId.make("local");
const clients = { id: "f-clients", name: "Clients" };

function project(id: string): Project {
  return {
    id: ProjectId.make(id),
    environmentId: local,
    title: id,
    workspaceRoot: `/projects/${id}`,
    repositoryIdentity: null,
    defaultModelSelection: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    scripts: [],
  };
}

function thread(id: string, projectId: ProjectId): EnvironmentThreadShell {
  return makeThreadFixture({ environmentId: local, id: ThreadId.make(id), projectId, title: id });
}

async function renderTouchSidebar(threads: EnvironmentThreadShell[]) {
  const workspace = project("workspace");
  const dropThreadsOnFolder = vi.fn().mockResolvedValue(undefined);
  vi.mocked(useThreadFolders).mockReturnValue({
    folders: [clients],
    available: true,
    moveThreads: vi.fn().mockResolvedValue(true),
    dropThreadsOnFolder,
    createFolder: vi.fn().mockResolvedValue(null),
    createFolderWithThreads: vi.fn().mockResolvedValue(undefined),
    renameFolder: vi.fn().mockResolvedValue(undefined),
    reorderFolders: vi.fn(),
    deleteFolder: vi.fn(),
  });
  const actual = await vi.importActual<typeof import("../hooks/useThreadActions")>(
    "../hooks/useThreadActions",
  );
  const archiveThread = vi.fn().mockResolvedValue({ _tag: "Success", value: undefined });
  vi.mocked(ThreadActions.useThreadActions).mockImplementation(() => ({
    ...actual.useThreadActions(),
    archiveThread,
  }));
  const show = vi.fn().mockResolvedValue(null);
  vi.mocked(readLocalApi).mockReturnValue({
    contextMenu: { show },
    dialogs: { confirm: vi.fn().mockResolvedValue(true) },
  } as unknown as LocalApi);
  vi.mocked(readEnvironmentScope).mockReturnValue(true);
  vi.mocked(useProjects).mockReturnValue([workspace]);
  vi.mocked(useEnvironmentScope).mockReturnValue(true);
  vi.mocked(useConnectedEnvironmentIds).mockReturnValue([local]);
  vi.mocked(useServerConfigs).mockReturnValue(
    new Map([[local, { environment: { capabilities: {} } }]]) as unknown as ReturnType<
      typeof useServerConfigs
    >,
  );
  vi.mocked(useQuietThreadShells).mockReturnValue(threads);
  vi.mocked(useThreadRouteTarget).mockReturnValue(null);
  vi.mocked(useHandleNewThread).mockReturnValue({
    activeDraftThread: null,
    activeThread: null,
    defaultProjectRef: { environmentId: local, projectId: workspace.id },
    defaultProjectFallbackReady: true,
    handleNewThread: vi.fn().mockResolvedValue(null),
    routeDraftId: null,
    routeThreadRef: null,
  });
  const screen = await render(
    <SidebarProvider>
      <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
    </SidebarProvider>,
  );
  return { screen, show, archiveThread, dropThreadsOnFolder };
}

function useTouchSettings(stack: DisposableStack) {
  const previous = getClientSettings();
  stack.defer(() => __setClientSettingsForTests(previous));
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    touchMode: "on",
    boringSidebarEnabled: true,
    confirmThreadArchive: false,
  });
}

function pointer(target: Element, type: string, point: { x: number; y: number }) {
  target.dispatchEvent(
    new PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      composed: true,
      pointerId: 3,
      pointerType: "touch",
      isPrimary: true,
      button: type === "pointermove" ? -1 : 0,
      buttons: type === "pointerup" ? 0 : 1,
      clientX: point.x,
      clientY: point.y,
    }),
  );
}

function rowElement(title: string) {
  const row = [...document.querySelectorAll<HTMLElement>("[data-sidebar-row]")].find((element) =>
    element.textContent?.includes(title),
  );
  if (!row) throw new Error(`Missing row: ${title}`);
  return row;
}

async function swipe(row: HTMLElement, dx: number, dy = 0) {
  const rect = row.getBoundingClientRect();
  const start = { x: rect.left + 20, y: rect.top + rect.height / 2 };
  await act(() => pointer(row, "pointerdown", start));
  for (const step of [0.1, 0.4, 0.7, 1]) {
    await act(() =>
      pointer(row, "pointermove", { x: start.x + dx * step, y: start.y + dy * step }),
    );
  }
  const end = { x: start.x + dx, y: start.y + dy };
  await act(() => pointer(row, "pointerup", end));
  const click = new MouseEvent("click", { bubbles: true, cancelable: true });
  row.dispatchEvent(click);
  return click;
}

describe("sidebar touch gestures", () => {
  it("opens the thread menu on a long-press at the press point and swallows the tap", async () => {
    using stack = new DisposableStack();
    useTouchSettings(stack);
    const { screen, show } = await renderTouchSidebar([
      thread("Contract review", ProjectId.make("workspace")),
    ]);
    await using _screen = screen;
    await expect.element(screen.getByText("Contract review").first()).toBeInTheDocument();

    const row = rowElement("Contract review");
    const rect = row.getBoundingClientRect();
    const point = { x: rect.left + 30, y: rect.top + 10 };
    pointer(row, "pointerdown", point);
    await vi.waitFor(() => expect(show).toHaveBeenCalledTimes(1));
    expect(show.mock.lastCall?.[1]).toEqual(point);
    pointer(row, "pointerup", point);
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    row.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
    expect(row.closest("[data-thread-row-swipe]")).not.toBeNull();
  });

  it("archives on a full right swipe through the menu's archive", async () => {
    using stack = new DisposableStack();
    useTouchSettings(stack);
    const { screen, archiveThread, show } = await renderTouchSidebar([
      thread("Invoice cleanup", ProjectId.make("workspace")),
    ]);
    await using _screen = screen;
    await expect.element(screen.getByText("Invoice cleanup").first()).toBeInTheDocument();

    const row = rowElement("Invoice cleanup");
    const click = await swipe(row, row.getBoundingClientRect().width);
    expect(click.defaultPrevented).toBe(true);
    await vi.waitFor(() => expect(archiveThread).toHaveBeenCalledTimes(1));
    expect(archiveThread.mock.lastCall?.[0]).toEqual(
      expect.objectContaining({ threadId: ThreadId.make("Invoice cleanup") }),
    );
    expect(show).not.toHaveBeenCalled();
  });

  it("moves a thread from the left swipe's Move sheet", async () => {
    using stack = new DisposableStack();
    useTouchSettings(stack);
    const { screen, dropThreadsOnFolder, archiveThread } = await renderTouchSidebar([
      thread("Hiring plan", ProjectId.make("workspace")),
    ]);
    await using _screen = screen;
    await expect.element(screen.getByText("Hiring plan").first()).toBeInTheDocument();

    await swipe(rowElement("Hiring plan"), -200);
    await vi.waitFor(() =>
      expect(document.querySelector("[data-thread-row-swipe=trailing]")).not.toBeNull(),
    );
    await userEvent.click(screen.getByRole("button", { name: "Move" }));
    await userEvent.click(screen.getByRole("menuitemradio", { name: "Clients" }));
    await vi.waitFor(() => expect(dropThreadsOnFolder).toHaveBeenCalledTimes(1));
    expect(dropThreadsOnFolder).toHaveBeenCalledWith(
      [expect.objectContaining({ title: "Hiring plan" })],
      clients.id,
    );
    expect(archiveThread).not.toHaveBeenCalled();
  });

  it("leaves a vertical drag to the list's scroll", async () => {
    using stack = new DisposableStack();
    useTouchSettings(stack);
    const { screen, archiveThread, show } = await renderTouchSidebar([
      thread("Old filing", ProjectId.make("workspace")),
    ]);
    await using _screen = screen;
    await expect.element(screen.getByText("Old filing").first()).toBeInTheDocument();

    {
      // Past the long-press delay, so neither a swipe nor a menu came of it.
      using _timers = fakeTimers();
      await swipe(rowElement("Old filing"), 12, 60);
      await act(() => vi.advanceTimersByTime(600));
    }
    expect(document.querySelector("[data-thread-row-swipe=closed]")).not.toBeNull();
    expect(archiveThread).not.toHaveBeenCalled();
    expect(show).not.toHaveBeenCalled();
  });
});
