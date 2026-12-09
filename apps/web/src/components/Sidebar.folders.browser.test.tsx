import appCss from "../index.css?inline";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  DEFAULT_CLIENT_SETTINGS,
  EnvironmentId,
  type LocalApi,
  ProjectId,
  SESSION_COORDINATOR_TAG,
  sessionThreadTag,
  ThreadId,
  threadFolderTag,
} from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../test/render";
import { makeThreadFixture } from "../test-fixtures";
import { useHandleNewThread } from "../hooks/useHandleNewThread";
import { useNowMinute } from "../hooks/useNowMinute";
import { __setClientSettingsForTests, getClientSettings } from "../hooks/useSettings";
import { useThreadFolders } from "../hooks/useThreadFolders";
import { useThreadRouteTarget } from "../hooks/useThreadRouteTarget";
import { useProjects, useQuietThreadShells, useServerConfigs } from "../state/entities";
import { useConnectedEnvironmentIds } from "../state/environments";
import { readEnvironmentScope, useEnvironmentScope } from "../state/session";
import { readLocalApi } from "../localApi";
import type { Project } from "../types";
import { useNeedsYouQueue } from "./nextNeedsYou";
import Sidebar from "./Sidebar";
import { SidebarProvider } from "./ui/sidebar";

vi.mock("./nextNeedsYou", { spy: true });
vi.mock("../state/entities", { spy: true });
vi.mock("../state/environments", { spy: true });
vi.mock("../hooks/useHandleNewThread", { spy: true });
vi.mock("../hooks/useNowMinute", { spy: true });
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

async function renderSidebar(
  threads: EnvironmentThreadShell[],
  route: ReturnType<typeof useThreadRouteTarget> = null,
) {
  const workspace = project("workspace");
  const moveThreads = vi.fn().mockResolvedValue(undefined);
  const dropThreadsOnFolder = vi.fn().mockResolvedValue(undefined);
  vi.mocked(useThreadFolders).mockReturnValue({
    folders: [clients, hiring],
    available: true,
    moveThreads,
    dropThreadsOnFolder,
    createFolder: vi.fn().mockResolvedValue(null),
    createFolderWithThreads: vi.fn().mockResolvedValue(undefined),
    renameFolder: vi.fn().mockResolvedValue(undefined),
    reorderFolders: vi.fn(),
    deleteFolder: vi.fn(),
  });
  vi.mocked(useProjects).mockReturnValue([workspace]);
  vi.mocked(useEnvironmentScope).mockReturnValue(true);
  // Rows drag only in a connected environment that has sent its config.
  vi.mocked(useConnectedEnvironmentIds).mockReturnValue([local]);
  vi.mocked(useServerConfigs).mockReturnValue(
    new Map([[local, { environment: { capabilities: {} } }]]) as unknown as ReturnType<
      typeof useServerConfigs
    >,
  );
  vi.mocked(useQuietThreadShells).mockReturnValue(threads);
  vi.mocked(useThreadRouteTarget).mockReturnValue(route);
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
  return { screen, moveThreads, dropThreadsOnFolder, workspace };
}

function pointerEvent(type: string, point: { x: number; y: number }, buttons: number) {
  return new PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    composed: true,
    pointerId: 1,
    isPrimary: true,
    button: 0,
    buttons,
    clientX: point.x,
    clientY: point.y,
  });
}

function centerOf(locator: { element(): Element }) {
  const rect = locator.element().getBoundingClientRect();
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}

async function dragThread(
  row: { element(): Element },
  target: { element(): Element },
  onHover?: () => void,
) {
  const from = centerOf(row);
  const to = centerOf(target);
  row.element().dispatchEvent(pointerEvent("pointerdown", from, 1));
  for (const point of [{ x: from.x, y: from.y + 10 }, to]) {
    document.dispatchEvent(pointerEvent("pointermove", point, 1));
    await vi.waitFor(() => expect(document.elementFromPoint(point.x, point.y)).not.toBeNull());
  }
  try {
    onHover?.();
  } finally {
    document.dispatchEvent(pointerEvent("pointerup", to, 0));
  }
}

describe("sidebar personal folders", () => {
  it("reopens a saved session from its icon and opens the conversation from the row", async () => {
    using stack = new DisposableStack();
    const styles = document.createElement("style");
    // The app mounts the sidebar in a fixed-width column.
    styles.textContent = appCss + "\n[data-slot=sidebar-wrapper] { flex-direction: column; }";
    document.head.append(styles);
    stack.defer(() => styles.remove());
    const previousSettings = getClientSettings();
    stack.defer(() => __setClientSettingsForTests(previousSettings));
    __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, boringSidebarEnabled: true });
    const workspace = ProjectId.make("workspace");
    const lane = {
      ...thread("lane", workspace, [sessionThreadTag("atlas")]),
      title: "Drippy Dip & MH Logistics — Replies and follow-ups",
    };
    const { screen } = await renderSidebar([
      thread("atlas", workspace, [threadFolderTag(clients.id)]),
      thread("saved-session", workspace, [SESSION_COORDINATOR_TAG]),
      thread("ordinary", workspace),
      lane,
    ]);
    await using _ownedScreen = screen;
    screen.container.style.inlineSize = "256px";

    const shortcuts = screen.getByRole("button", { name: "Open in session mode", exact: true });
    await expect.element(shortcuts.nth(1)).toBeVisible();
    await expect.element(shortcuts.nth(2)).not.toBeInTheDocument();

    const atlasRow = screen.getByRole("button", { name: "atlas, workspace", exact: true });
    const laneRow = screen.getByRole("button", { name: `${lane.title}, workspace`, exact: true });
    const shortcut = atlasRow.getByRole("button", { name: "Open in session mode" });
    const disclosure = atlasRow.getByRole("button", { name: "Session lanes for atlas" });

    await expect.element(shortcut).toBeVisible();
    await expect.element(laneRow).toBeVisible();
    expect(atlasRow.element().getBoundingClientRect().width).toBeLessThanOrEqual(256);
    expect(laneRow.element().getBoundingClientRect().right).toBeCloseTo(
      atlasRow.element().getBoundingClientRect().right,
    );
    await disclosure.click();
    await expect.element(laneRow).not.toBeInTheDocument();
    await expect.element(shortcut).toBeVisible();
    await disclosure.click();
    await expect.element(laneRow).toBeVisible();
    await shortcut.click();
    await vi.waitFor(() =>
      expect(screen.router?.state.location.pathname).toBe("/session/local/atlas"),
    );
    await screen.getByText("atlas", { exact: true }).click();
    await vi.waitFor(() => expect(screen.router?.state.location.pathname).toBe("/local/atlas"));
    await laneRow.click();
    await vi.waitFor(() => expect(screen.router?.state.location.pathname).toBe("/local/lane"));
  });

  it.each(["click", "keyboard"])(
    "opens a new reply directly from Needs You by %s",
    async (method) => {
      using stack = new DisposableStack();
      const previousSettings = getClientSettings();
      stack.defer(() => __setClientSettingsForTests(previousSettings));
      __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, boringSidebarEnabled: true });
      const published = {
        ...thread("publish-rei-catalog", ProjectId.make("workspace")),
        title: "Publish REI Catalog",
      };
      const ref = { environmentId: local, threadId: published.id };
      vi.mocked(useNeedsYouQueue).mockReturnValue([
        { key: scopedThreadKey(ref), ref, kind: "review", sinceMs: Date.now() },
      ]);
      stack.defer(() => vi.mocked(useNeedsYouQueue).mockReset());

      const { screen } = await renderSidebar([published]);
      await using _ownedScreen = screen;
      const row = screen.getByRole("button", {
        name: "Publish REI Catalog, workspace",
        exact: true,
      });
      await expect
        .element(row.getByRole("button", { name: "Review", exact: true }))
        .not.toBeInTheDocument();
      if (method === "click") {
        await row.click();
      } else {
        (row.element() as HTMLElement).focus();
        await userEvent.keyboard("{Enter}");
      }
      await vi.waitFor(() =>
        expect(screen.router?.state.location.pathname).toBe("/local/publish-rei-catalog"),
      );
    },
  );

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

  it.each([true, false])(
    "provides a pinned shortcut to a lane and preserves its Session home (folders: %s)",
    async (boringSidebarEnabled) => {
      using stack = new DisposableStack();
      const previousSettings = getClientSettings();
      stack.defer(() => __setClientSettingsForTests(previousSettings));
      __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, boringSidebarEnabled });
      const workspace = ProjectId.make("workspace");
      const atlas = thread("atlas", workspace, [threadFolderTag(clients.id)]);
      const lane = {
        ...thread("venchi", workspace, [sessionThreadTag(atlas.id)]),
        title: "Venchi Gift Address",
      };
      const filed = thread("Filed conversation", workspace, [threadFolderTag(clients.id)]);
      const pin = (item: EnvironmentThreadShell) => ({
        ...item,
        pinnedAt: "2026-01-01T00:00:00.000Z",
      });
      const shells = [atlas, pin(lane), pin(filed)];
      const { screen } = await renderSidebar(shells);
      await using _screen = screen;

      const laneShortcut = screen.getByTestId("sidebar-row-card").getByText(lane.title);
      const laneHome = screen.getByTestId("sidebar-row-folder").getByText(lane.title);
      await expect.element(laneShortcut).toBeVisible();
      await expect.element(laneHome).toBeVisible();
      const disclosure = screen.getByRole("button", { name: "Session lanes for atlas" });
      await disclosure.click();
      await expect.element(laneHome).not.toBeInTheDocument();
      await expect.element(laneShortcut).toBeVisible();
      await disclosure.click();
      await laneHome.click();
      await vi.waitFor(() => expect(screen.router?.state.location.pathname).toBe("/local/venchi"));
      await screen.getByText("atlas", { exact: true }).click();
      await laneShortcut.click();
      await vi.waitFor(() => expect(screen.router?.state.location.pathname).toBe("/local/venchi"));
      if (boringSidebarEnabled) {
        await expect
          .element(screen.getByTestId("sidebar-row-folder").getByText(filed.title))
          .toBeVisible();
        await expect
          .element(screen.getByTestId("sidebar-row-card").getByText(filed.title))
          .toBeVisible();
      }
      vi.mocked(useQuietThreadShells).mockReturnValue([atlas, lane, filed]);
      await screen.rerender(
        <SidebarProvider>
          <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
        </SidebarProvider>,
      );
      await expect.element(laneShortcut).not.toBeInTheDocument();
      await expect.element(laneHome).toBeVisible();
    },
  );

  it("aligns pinned shortcuts and folder copies through age, hover, and nesting", async () => {
    using stack = new DisposableStack();
    const styles = document.createElement("style");
    styles.textContent = appCss + "\n[data-slot=sidebar-wrapper] { flex-direction: column; }";
    document.head.append(styles);
    stack.defer(() => styles.remove());
    const previousSettings = getClientSettings();
    stack.defer(() => __setClientSettingsForTests(previousSettings));
    __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, boringSidebarEnabled: true });
    vi.mocked(readEnvironmentScope).mockReturnValue(true);

    const workspace = ProjectId.make("workspace");
    const folder = threadFolderTag(clients.id);
    const atlas = thread("Atlas session", workspace, [folder]);
    const now = "2026-01-02T12:00:00.000Z";
    vi.mocked(useNowMinute).mockReturnValue(now.slice(0, 16));
    stack.defer(() => vi.mocked(useNowMinute).mockReset());
    const pin = (item: EnvironmentThreadShell, minutes: number) => ({
      ...item,
      pinnedAt: now,
      updatedAt: new Date(Date.parse(now) - minutes * 60_000).toISOString(),
    });
    const plain = pin(thread("Connect Xun’s Email and Calendar", workspace, [folder]), 34);
    const continued = pin(thread("Venchi gifts", workspace, [folder]), 3);
    continued.lineage = { ...continued.lineage, continuation: true };
    const lane = pin(
      thread("Justin’s Kids Gift Checkout and Delivery", workspace, [sessionThreadTag(atlas.id)]),
      8,
    );
    const { screen } = await renderSidebar([atlas, plain, continued, lane], {
      kind: "server",
      threadRef: { environmentId: local, threadId: plain.id },
    });
    await using _screen = screen;

    const folderRow = (title: string) =>
      screen.getByTestId("sidebar-row-folder").filter({ hasText: title });
    const plainRow = folderRow(plain.title);
    const continuedRow = folderRow(continued.title);
    const laneRow = folderRow(lane.title);
    const shortcut = screen.getByTestId("sidebar-row-card").filter({ hasText: lane.title });
    const pinX = (row: typeof plainRow) =>
      row.getByRole("button", { name: "Unpin thread" }).element().getBoundingClientRect().x;
    const titleX = (row: typeof plainRow) =>
      row.element().querySelector("[data-sidebar-title]")!.getBoundingClientRect().x;

    screen.container.style.inlineSize = "320px";
    const shortcutTitleX = titleX(shortcut);
    await userEvent.hover(shortcut);
    await expect.element(page.getByText(/ · 8m$/)).toBeVisible();
    expect(titleX(shortcut)).toBeCloseTo(shortcutTitleX);
    await userEvent.unhover(shortcut);

    for (const width of [320, 224]) {
      screen.container.style.inlineSize = `${width}px`;
      // Duo redesign: status rides on the emoji, so each row's right edge shows its age.
      await expect.element(continuedRow.getByText("3m", { exact: true })).toBeVisible();
      await expect.element(plainRow.getByText("34m", { exact: true })).toBeVisible();
      const x = pinX(plainRow);
      expect(pinX(continuedRow)).toBeCloseTo(x);
      expect(pinX(laneRow)).toBeCloseTo(x);
      expect(pinX(shortcut)).toBeCloseTo(x);
      expect(titleX(continuedRow)).toBeCloseTo(titleX(plainRow));
      expect(titleX(laneRow)).toBeGreaterThan(titleX(plainRow));

      await userEvent.hover(laneRow);
      expect(pinX(laneRow)).toBeCloseTo(x);
      await userEvent.unhover(laneRow);
      await expect.element(plainRow).toHaveAttribute("aria-current", "page");
      (laneRow.element() as HTMLElement).focus();
      await userEvent.keyboard("{Enter}");
      await vi.waitFor(() =>
        expect(screen.router?.state.location.pathname).toBe(`/local/${lane.id}`),
      );
      expect(pinX(laneRow)).toBeCloseTo(x);
    }
  });

  it.each([true, false])(
    "keeps the title-drift dot fixed on hover and keyboard focus (compact sidebar: %s)",
    async (boringSidebarEnabled) => {
      using stack = new DisposableStack();
      const styles = document.createElement("style");
      styles.textContent = appCss;
      document.head.append(styles);
      stack.defer(() => styles.remove());
      const previousSettings = getClientSettings();
      stack.defer(() => __setClientSettingsForTests(previousSettings));
      __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, boringSidebarEnabled });
      vi.mocked(readEnvironmentScope).mockReturnValue(true);
      const workspace = ProjectId.make("workspace");
      const flagged = thread(
        "Contract review",
        workspace,
        boringSidebarEnabled ? [threadFolderTag(hiring.id)] : [],
      );
      const { screen } = await renderSidebar([
        {
          ...flagged,
          ...(!boringSidebarEnabled ? { pinnedAt: "2026-01-01T00:00:00Z" } : {}),
          source: { ...flagged.source, titleDrift: true },
        },
        thread("Invoice cleanup", workspace, [threadFolderTag(hiring.id)]),
      ]);
      await using _screen = screen;

      const dot = screen.getByRole("img", { name: "Title may be out of date" });
      const row = screen
        .getByTestId(boringSidebarEnabled ? "sidebar-row-folder" : "sidebar-row-card")
        .filter({ hasText: "Contract review" });
      const action = row.getByRole("button", { name: "Regenerate title" });
      const title = row.getByText("Contract review", { exact: true });
      await expect.element(dot).toBeVisible();
      const position = (element: Element) => {
        const { x, y, width, height } = element.getBoundingClientRect();
        return { x, y, width, height };
      };
      const originalDot = dot.element();
      const bounds = position(originalDot);
      const titleBounds = position(title.element());
      const expectFixed = () => {
        expect(dot.element()).toBe(originalDot);
        expect(position(originalDot)).toEqual(bounds);
        expect(position(title.element())).toEqual(titleBounds);
        expect(getComputedStyle(originalDot).opacity).toBe("1");
      };
      expect(getComputedStyle(action.element()).opacity).toBe("0");

      await userEvent.hover(row);
      expect(getComputedStyle(action.element()).opacity).toBe("1");
      expectFixed();

      await userEvent.unhover(row);
      (row.element() as HTMLElement).focus();
      for (let tab = 0; tab < 5 && document.activeElement !== action.element(); tab++) {
        await userEvent.keyboard("{Tab}");
      }
      expect(document.activeElement).toBe(action.element());
      expect(action.element().matches(":focus-visible")).toBe(true);
      expect(getComputedStyle(action.element()).opacity).toBe("1");
      expectFixed();
    },
  );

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

  it("moves a dragged thread into a whole folder, takes it out on a project header, and ignores its own folder", async () => {
    using stack = new DisposableStack();
    const previousSettings = getClientSettings();
    stack.defer(() => __setClientSettingsForTests(previousSettings));
    __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, boringSidebarEnabled: true });
    vi.mocked(readEnvironmentScope).mockReturnValue(true);
    const workspace = ProjectId.make("workspace");
    const { screen, dropThreadsOnFolder } = await renderSidebar([
      thread("Contract review", workspace, [threadFolderTag(hiring.id)]),
      thread("Client kickoff", workspace, [threadFolderTag(clients.id)]),
      thread("Invoice cleanup", workspace),
    ]);
    await using _screen = screen;

    const folderHeader = (name: string) =>
      screen
        .getByTestId("sidebar-personal-folder")
        .filter({ hasText: name })
        .getByRole("button")
        .first();
    const clientFolder = folderHeader("Clients").element().closest("[data-sidebar-folder-drop]");
    await dragThread(
      screen.getByText("Invoice cleanup").first(),
      screen.getByText("Client kickoff").first(),
      () => {
        expect(clientFolder).toHaveAttribute("data-sidebar-folder-over", "true");
        expect(clientFolder).toContainElement(folderHeader("Clients").element());
        expect(clientFolder).toContainElement(screen.getByText("Client kickoff").element());
      },
    );
    expect(clientFolder).not.toHaveAttribute("data-sidebar-folder-over");
    await vi.waitFor(() => expect(dropThreadsOnFolder).toHaveBeenCalledTimes(1));
    expect(dropThreadsOnFolder).toHaveBeenLastCalledWith(
      [expect.objectContaining({ title: "Invoice cleanup" })],
      clients.id,
    );

    await dragThread(
      screen.getByText("Contract review").first(),
      screen.getByTestId("sidebar-project-folder").getByRole("button").first(),
    );
    await vi.waitFor(() => expect(dropThreadsOnFolder).toHaveBeenCalledTimes(2));
    expect(dropThreadsOnFolder).toHaveBeenLastCalledWith(
      [expect.objectContaining({ title: "Contract review" })],
      null,
    );

    await dragThread(screen.getByText("Contract review").first(), folderHeader("Hiring"));
    expect(dropThreadsOnFolder).toHaveBeenCalledTimes(2);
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
