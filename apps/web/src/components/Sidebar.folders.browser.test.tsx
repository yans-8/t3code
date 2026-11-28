import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  DEFAULT_CLIENT_SETTINGS,
  EnvironmentId,
  type LocalApi,
  ProjectId,
  ThreadId,
  threadFolderTag,
} from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { render } from "../../test/render";
import { makeThreadFixture } from "../test-fixtures";
import { useHandleNewThread } from "../hooks/useHandleNewThread";
import { __setClientSettingsForTests, getClientSettings } from "../hooks/useSettings";
import { useThreadFolders } from "../hooks/useThreadFolders";
import { useThreadRouteTarget } from "../hooks/useThreadRouteTarget";
import { useProjects, useQuietThreadShells } from "../state/entities";
import { readEnvironmentScope } from "../state/session";
import { readLocalApi } from "../localApi";
import type { Project } from "../types";
import Sidebar from "./Sidebar";
import { SidebarProvider } from "./ui/sidebar";

vi.mock("../state/entities", { spy: true });
vi.mock("../hooks/useHandleNewThread", { spy: true });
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
const hiring = { id: "f-hiring", name: "Hiring" };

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

function thread(id: string, projectId: ProjectId, tags?: string[]): EnvironmentThreadShell {
  const fixture = makeThreadFixture({
    environmentId: local,
    id: ThreadId.make(id),
    projectId,
    title: id,
  });
  return tags ? { ...fixture, source: { ...fixture.source, tags } } : fixture;
}

async function renderSidebar(threads: EnvironmentThreadShell[]) {
  const workspace = project("workspace");
  const moveThreads = vi.fn().mockResolvedValue(undefined);
  vi.mocked(useThreadFolders).mockReturnValue({
    folders: [clients, hiring],
    available: true,
    moveThreads,
    createFolder: vi.fn().mockResolvedValue(null),
    createFolderWithThreads: vi.fn().mockResolvedValue(undefined),
    renameFolder: vi.fn().mockResolvedValue(undefined),
    deleteFolder: vi.fn(),
  });
  vi.mocked(useProjects).mockReturnValue([workspace]);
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
  return { screen, moveThreads, workspace };
}

describe("sidebar personal folders", () => {
  it("lists a filed thread in its folder instead of its project's, and keeps empty folders", async () => {
    using stack = new DisposableStack();
    const previousSettings = getClientSettings();
    stack.defer(() => __setClientSettingsForTests(previousSettings));
    __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, boringSidebarEnabled: true });
    const workspace = ProjectId.make("workspace");
    const { screen } = await renderSidebar([
      thread("Contract review", workspace, [threadFolderTag(hiring.id)]),
      thread("Invoice cleanup", workspace),
      // A deleted folder's leftover tag matches nothing, so the thread stays in its project.
      thread("Old filing", workspace, [threadFolderTag("deleted-folder")]),
    ]);
    await using _screen = screen;

    const folders = screen.getByTestId("sidebar-personal-folder");
    await expect.element(folders.nth(0)).toHaveTextContent("Clients");
    await expect.element(folders.nth(1)).toHaveTextContent("Hiring");
    const rowOrder = [...document.querySelectorAll("[data-sidebar-row]")].map(
      (row) => row.textContent?.trim() ?? "",
    );
    const hiringIndex = rowOrder.findIndex((text) => text.startsWith("Hiring"));
    // The project folder row also carries its favicon initials.
    const projectIndex = rowOrder.findIndex((text) => text.endsWith("workspace"));
    const filedIndex = rowOrder.findIndex((text) => text.includes("Contract review"));
    expect(hiringIndex).toBeGreaterThan(-1);
    expect(filedIndex).toBeGreaterThan(hiringIndex);
    expect(filedIndex).toBeLessThan(projectIndex);
    for (const title of ["Invoice cleanup", "Old filing"]) {
      expect(rowOrder.findIndex((text) => text.includes(title))).toBeGreaterThan(projectIndex);
    }
  });

  it("moves a thread from its menu, with its current folder checked", async () => {
    using stack = new DisposableStack();
    const previousSettings = getClientSettings();
    stack.defer(() => __setClientSettingsForTests(previousSettings));
    __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, boringSidebarEnabled: true });
    const filed = thread("Contract review", ProjectId.make("workspace"), [
      threadFolderTag(hiring.id),
    ]);
    const show = vi.fn().mockResolvedValue(`move-to-folder:${clients.id}`);
    vi.mocked(readLocalApi).mockReturnValue({ contextMenu: { show } } as unknown as LocalApi);
    vi.mocked(readEnvironmentScope).mockReturnValue(true);
    const { screen, moveThreads } = await renderSidebar([filed]);
    await using _screen = screen;

    await userEvent.click(screen.getByText("Contract review").first(), { button: "right" });
    await vi.waitFor(() => expect(moveThreads).toHaveBeenCalledTimes(1));
    const menu = show.mock.lastCall?.[0] as Array<{
      id: string;
      children?: Array<{ id: string; checked?: boolean }>;
    }>;
    const moveItem = menu.find((item) => item.id === "move-to-folder");
    expect(moveItem?.children?.find((child) => child.checked)?.id).toBe(
      `move-to-folder:${hiring.id}`,
    );
    expect(moveThreads).toHaveBeenCalledWith(
      [expect.objectContaining({ id: filed.id, environmentId: local })],
      clients.id,
    );
  });

  it("offers no folders outside the boring sidebar", async () => {
    using stack = new DisposableStack();
    const previousSettings = getClientSettings();
    stack.defer(() => __setClientSettingsForTests(previousSettings));
    __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, boringSidebarEnabled: false });
    const show = vi.fn().mockResolvedValue(null);
    vi.mocked(readLocalApi).mockReturnValue({ contextMenu: { show } } as unknown as LocalApi);
    const { screen } = await renderSidebar([
      thread("Contract review", ProjectId.make("workspace"), [threadFolderTag(hiring.id)]),
    ]);
    await using _screen = screen;

    await expect.element(screen.getByText("Contract review").first()).toBeInTheDocument();
    expect(document.querySelector("[data-testid=sidebar-personal-folder]")).toBeNull();
    await userEvent.click(screen.getByText("Contract review").first(), { button: "right" });
    await vi.waitFor(() => expect(show).toHaveBeenCalledTimes(1));
    const menu = show.mock.lastCall?.[0] as Array<{ id: string }>;
    expect(menu.some((item) => item.id === "move-to-folder")).toBe(false);
  });
});
