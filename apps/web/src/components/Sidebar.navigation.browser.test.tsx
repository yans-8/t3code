import { createMemoryHistory } from "@tanstack/react-router";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { AppRoot } from "~/AppRoot";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import * as primaryAuth from "~/environments/primary/auth";
import { getRouter } from "~/router";
import {
  ENVIRONMENT_ID,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { render } from "../../test/render";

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

it("leaves the thread unchanged while Tidy is open and resumes cycling after it closes", async () => {
  const first = threadWithHistory("tidy-first", 1);
  const second = threadWithHistory("tidy-second", 1);
  using _environment = installFakeEnvironment([first, second]);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  using _auth = vi
    .spyOn(primaryAuth, "resolveInitialServerAuthGateState")
    .mockResolvedValue({ status: "authenticated" });
  await page.viewport(1400, 900);
  const path = `/${ENVIRONMENT_ID}/${first.id}`;
  const router = getRouter(createMemoryHistory({ initialEntries: [path] }));
  await router.load();
  await using screen = await render(<AppRoot router={router} />, { router: false });
  await expect.element(screen.getByText(second.title, { exact: true }).first()).toBeVisible();
  const tidy = screen.getByRole("button", { name: "Tidy threads" });
  await tidy.click();
  const dialog = page.getByRole("dialog", { name: "Tidy threads" });
  await expect.element(dialog).toBeVisible();

  await userEvent.keyboard("{Control>}{Tab}{/Control}");
  await userEvent.keyboard("{Control>}{Shift>}{Tab}{/Shift}{/Control}");
  await expect.element(dialog).toBeVisible();
  expect(router.state.location.pathname).toBe(path);

  await dialog.getByRole("button", { name: "Close" }).click();
  await expect.element(dialog).not.toBeInTheDocument();
  await expect.element(tidy).toHaveFocus();
  await userEvent.keyboard("{Control>}{Tab}{/Control}");
  await expect.poll(() => router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${second.id}`);
});
