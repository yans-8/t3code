import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { createMemoryHistory } from "@tanstack/react-router";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";

import { AppRoot } from "~/AppRoot";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import * as primaryAuth from "~/environments/primary/auth";
import { getRouter } from "~/router";
import { claimReading } from "~/speech/readingPlaybackStore";
import { setThreadMediaPlaying } from "~/speech/threadMediaPlayback";
import {
  ENVIRONMENT_ID,
  installFakeEnvironment,
  publishThread,
  threadWithHistory,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { act, fakeTimers, render } from "../../test/render";
import { useThreadSelectionStore } from "../threadSelectionStore";

vi.mock("~/environments/primary/auth", { spy: true });
vi.mock("~/components/ThreadRouteView", () => ({ ThreadRouteView: () => null }));

vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

it("shows activity on threads and collapsed folders, and opens the active thread from Search", async () => {
  const finished = threadWithHistory("computer-activity", 1);
  const computer = {
    ...finished,
    runs: finished.runs.map((run) => ({ ...run, status: "running" as const, completedAt: null })),
    computerUseActive: true,
  };
  const audio = threadWithHistory("audio-activity", 1);
  const other = threadWithHistory("other", 1);
  using _environment = installFakeEnvironment([computer, audio, other]);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    boringSidebarEnabled: true,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  using _auth = vi
    .spyOn(primaryAuth, "resolveInitialServerAuthGateState")
    .mockResolvedValue({ status: "authenticated" });
  await page.viewport(1400, 900);
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${other.id}`] }),
  );
  await router.load();
  await using screen = await render(<AppRoot router={router} />, { router: false });
  const computerShortcut = screen.getByRole("button", { name: /Computer Use active · Open/ });
  const audioShortcut = screen.getByRole("button", { name: /Audio playing · Open/ });
  const folder = screen.getByTestId("sidebar-project-folder");
  const release = claimReading(
    "activity-test",
    () => {},
    undefined,
    scopeThreadRef(ENVIRONMENT_ID, audio.id),
  );
  try {
    await expect.element(computerShortcut).toBeVisible();
    await expect.element(audioShortcut).not.toBeInTheDocument();
    release.markPlaying();
    await expect.element(audioShortcut).toBeVisible();

    const disclosure = folder.getByRole("button", { expanded: true }).first();
    (disclosure.element() as HTMLButtonElement).click();
    const collapsed = folder.getByRole("button", { expanded: false }).first();
    await expect.element(collapsed).toBeVisible();
    expect(collapsed.element().innerHTML).toContain('aria-label="Computer Use active"');
    expect(collapsed.element().innerHTML).toContain('aria-label="Audio playing"');

    const toggleSidebar = screen.getByRole("button", { name: "Toggle main sidebar" }).first();
    (toggleSidebar.element() as HTMLButtonElement).click();
    await vi.waitFor(() => {
      const shortcuts = document.querySelector("[data-workspace-activity-shortcuts]");
      expect(shortcuts?.querySelectorAll("button")).toHaveLength(2);
    });
    const selection = useThreadSelectionStore.getState();
    using _selection = { [Symbol.dispose]: selection.clearSelection };
    const key = (id: typeof audio.id) => scopedThreadKey(scopeThreadRef(ENVIRONMENT_ID, id));
    await act(() => selection.toggleThread(key(audio.id), key(other.id)));
    expect(useThreadSelectionStore.getState().selectedThreadKeys.size).toBe(2);
    await computerShortcut.click();
    await vi.waitFor(() =>
      expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${computer.id}`),
    );
    expect(useThreadSelectionStore.getState().selectedThreadKeys.size).toBe(0);
    await audioShortcut.click();
    await vi.waitFor(() =>
      expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${audio.id}`),
    );
  } finally {
    release();
  }
  await expect.element(audioShortcut).not.toBeInTheDocument();

  const attachment = document.createElement("audio");
  setThreadMediaPlaying(attachment, scopeThreadRef(ENVIRONMENT_ID, audio.id));
  try {
    await expect.element(audioShortcut).toBeVisible();
  } finally {
    setThreadMediaPlaying(attachment, null);
  }
  await expect.element(audioShortcut).not.toBeInTheDocument();

  using _timers = fakeTimers();
  const betweenCalls = { ...computer, computerUseActive: false };
  await act(() => publishThread(betweenCalls));
  await act(() => vi.advanceTimersByTime(1_000));
  await expect.element(computerShortcut).toBeVisible();

  await act(() => publishThread(computer));
  await act(() => vi.advanceTimersByTime(2_000));
  await expect.element(computerShortcut).toBeVisible();

  await act(() => publishThread(betweenCalls));
  await act(() => vi.advanceTimersByTime(2_000));
  await expect.element(computerShortcut).not.toBeInTheDocument();

  await act(() => publishThread(computer));
  await expect.element(computerShortcut).toBeVisible();
  await act(() => publishThread(betweenCalls));
  await act(() => publishThread(finished));
  await expect.element(computerShortcut).not.toBeInTheDocument();
});
