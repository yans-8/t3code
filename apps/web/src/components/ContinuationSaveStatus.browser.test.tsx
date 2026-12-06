import { createMemoryHistory } from "@tanstack/react-router";
import { ORCHESTRATION_V2_WS_METHODS, type ThreadId } from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { AppRoot } from "~/AppRoot";
import "~/components/ChatView";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import stylesheet from "~/index.css?inline";
import { getRouter } from "~/router";
import { readEnvironmentSupportsFreshSessionFork } from "~/state/entities";

import {
  ENVIRONMENT_ID,
  answerRpc,
  installFakeEnvironment,
  publishThread,
  threadWithHistory,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { act, render } from "../../test/render";

vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

it("opens and focuses a continuation with inline context progress while the save is pending", async () => {
  await page.viewport(1400, 900);
  const style = document.createElement("style");
  style.textContent = stylesheet;
  document.head.append(style);
  using _style = { [Symbol.dispose]: () => style.remove() };
  const source = threadWithHistory("venchi-source", 1);
  const targetTitle = "Venchi Gift Address Issues";
  using _environment = installFakeEnvironment([source], {
    acceptCommands: true,
    supportsContinuation: true,
  });
  const save = Promise.withResolvers<void>();
  using _continuation = answerRpc(
    ORCHESTRATION_V2_WS_METHODS.continueThread,
    (input: { targetThreadId: ThreadId }) =>
      Effect.promise(async () => {
        await publishThread({ id: input.targetThreadId, title: targetTitle, runs: [], items: [] });
        await save.promise;
        return {
          sequence: 3,
          targetThreadId: input.targetThreadId,
          sourceArchived: true,
          contextUpdate: { status: "updated", path: "/workspace/CONTEXT.md", updatedAt: null },
        };
      }),
  );
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${source.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, { router: false });

  await expect.element(page.getByText(`Answer 0 for ${source.id}.`)).toBeVisible();
  await vi.waitFor(
    () => expect(readEnvironmentSupportsFreshSessionFork(ENVIRONMENT_ID)).toBe(true),
    { timeout: 5000 },
  );
  await page.getByRole("button", { name: `Thread actions for ${source.title}` }).click();
  await page.getByRole("menuitem", { name: "Continue in new thread" }).click();

  const editor = page.getByTestId("composer-editor");
  const progress = page.getByText("Saving project context…", { exact: true });
  await expect.element(editor).toHaveFocus();
  await expect.element(page.getByRole("textbox", { name: `Message ${targetTitle}` })).toBeVisible();
  await expect.element(progress).toBeVisible();
  expect(progress.element().closest("[data-sidebar-row]")?.textContent).toContain(targetTitle);
  await userEvent.keyboard("Continue the address check");
  await expect.element(editor).toHaveTextContent("Continue the address check");

  await page.getByRole("button", { name: "Toggle main sidebar" }).click();
  await expect
    .poll(() =>
      progress.elements().some((element) => element.closest("[data-chat-header]") !== null),
    )
    .toBe(true);

  await act(() => save.resolve());
  await expect.poll(() => progress.elements().length).toBe(0);
  await expect.element(editor).toHaveTextContent("Continue the address check");
  await expect
    .element(page.getByText("New thread ready · original archived"))
    .not.toBeInTheDocument();
});
