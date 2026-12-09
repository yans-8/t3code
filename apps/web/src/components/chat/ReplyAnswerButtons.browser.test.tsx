import { createMemoryHistory } from "@tanstack/react-router";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { AppRoot } from "~/AppRoot";
// Importing the thread view up front keeps its first load out of the test's timeout.
import "~/components/ChatView";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import {
  ENVIRONMENT_ID,
  dispatchedCommands,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
  type FakeThread,
} from "../../../test/fakeEnvironment";
import { render } from "../../../test/render";

vi.mock("../../../../../packages/client-runtime/src/connection/driver.ts", async (original) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    original<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

/** A one-turn thread whose reply ends on a question with clear options. */
function threadAsking(name: string, reply: string): FakeThread {
  const thread = threadWithHistory(name, 1);
  return {
    ...thread,
    items: thread.items.map((item) =>
      item.type === "assistant_message" ? { ...item, text: reply } : item,
    ),
  };
}

const messageTexts = () =>
  dispatchedCommands().flatMap((command) =>
    command.type === "message.dispatch" ? [command.text] : [],
  );

it("answers the latest reply's question with a button or its number key", async () => {
  const thread = threadAsking(
    "answer-buttons",
    "The fix is ready on the branch.\n\nShould I ship it now or wait for review?",
  );
  using _environment = installFakeEnvironment([thread], { acceptCommands: true });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  await page.viewport(1200, 800);
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, { router: false });

  const ship = page.getByRole("button", { name: /Ship it now/i });
  await expect.element(ship).toBeVisible();
  await expect.element(page.getByRole("button", { name: /Wait for review/i })).toBeVisible();
  // The composer's own chips stay away, so the answers are offered once.
  expect(document.querySelectorAll("[data-answer-buttons]")).toHaveLength(1);

  // A digit typed into the composer is text, not an answer.
  const editor = page.getByTestId("composer-editor");
  await userEvent.click(editor);
  await userEvent.keyboard("x");
  await userEvent.keyboard("2");
  expect(messageTexts()).toEqual([]);
  await userEvent.keyboard("{Backspace}{Backspace}");

  await userEvent.keyboard("2");
  await vi.waitFor(() => expect(messageTexts()).toHaveLength(1));
  expect(messageTexts()[0]).toMatch(/wait for review/i);
});
