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

it("offers the latest reply's answers in the composer and answers its number keys", async () => {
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

  // The first answer is the composer's faded text; the others are links beside it. No buttons.
  const choices = page.getByRole("button", { name: /Send reply: Wait for review/i });
  await expect.element(choices).toBeVisible();
  expect(
    document
      .querySelector("[data-chat-composer-inline-choices]")
      ?.closest("[data-chat-composer-form]"),
  ).not.toBeNull();
  expect(document.querySelectorAll("[data-answer-buttons]")).toHaveLength(0);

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

it("tells the user to press a number for a numbered menu", async () => {
  const thread = threadAsking(
    "answer-menu",
    "Two ways to go:\n\n1. Keep bare digits\n2. Require Alt\n\nWhich one do you prefer?",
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

  await expect.element(page.getByText(/Press 1–2 to answer/)).toBeVisible();
  expect(document.querySelector("[data-chat-composer-inline-choices]")).toBeNull();

  await userEvent.keyboard("1");
  await vi.waitFor(() => expect(messageTexts()).toHaveLength(1));
  expect(messageTexts()[0]).toMatch(/keep bare digits/i);
});

it("Tab inserts the first answer and Tab again swaps in the next", async () => {
  const thread = threadAsking(
    "answer-cycle",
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

  const editor = page.getByTestId("composer-editor");
  await expect
    .element(page.getByRole("button", { name: /Send reply: Wait for review/i }))
    .toBeVisible();
  await userEvent.click(editor);
  const draft = () => JSON.stringify(editor.element().textContent);
  await userEvent.keyboard("{Tab}");
  await vi.waitFor(() => expect(draft()).toMatch(/ship it now/i));
  await userEvent.keyboard("{Tab}");
  await vi.waitFor(() => expect(draft()).toMatch(/wait for review/i));
  await userEvent.keyboard("{Tab}");
  await vi.waitFor(() => expect(draft()).toMatch(/ship it now/i));
  expect(messageTexts()).toEqual([]);
});
