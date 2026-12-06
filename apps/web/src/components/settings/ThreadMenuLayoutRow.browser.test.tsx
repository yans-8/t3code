import { describe, expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import { __setClientSettingsForTests, getClientSettings } from "../../hooks/useSettings";
import { ToastProvider } from "../ui/toast";
import { ThreadMenuLayoutRow } from "./ThreadMenuLayoutRow";

describe("thread menu editor", () => {
  it("moves, hides, restores, and undoes changes", async () => {
    const previous = getClientSettings();
    using cleanup = new DisposableStack();
    cleanup.defer(() => __setClientSettingsForTests(previous));
    __setClientSettingsForTests({ ...previous, threadMenuLayout: { order: [], hidden: [] } });
    await using _screen = await render(
      <ToastProvider>
        <ThreadMenuLayoutRow />
      </ToastProvider>,
    );
    await page.getByRole("button", { name: "Move Open in session mode up" }).click();
    expect(getClientSettings().threadMenuLayout.order[0]).toBe("open-session-mode");
    await page.getByRole("button", { name: "Hide Find in thread from the menu" }).click();
    expect(getClientSettings().threadMenuLayout.hidden).toContain("find");
    await page.getByRole("button", { name: "Show Find in thread in the menu" }).click();
    expect(getClientSettings().threadMenuLayout.hidden).not.toContain("find");
    await page.getByRole("button", { name: "Undo" }).first().click();
    expect(getClientSettings().threadMenuLayout.hidden).toContain("find");
  });
});
