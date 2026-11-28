import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";

import { render } from "../../../test/render";
import {
  __resetClientSettingsPersistenceForTests,
  __setClientSettingsForTests,
  getClientSettings,
} from "../../hooks/useSettings";
import { Switch } from "../ui/switch";
import { SettingsPageContainer, SettingsRow, SettingsSection } from "./settingsLayout";

import "../../index.css";

function Page() {
  return (
    <SettingsPageContainer>
      <SettingsSection title="Display">
        <SettingsRow
          id="time-format"
          title="Time format"
          control={<Switch aria-label="Time format switch" />}
        />
        <SettingsRow id="chat-width" title="Chat width" />
      </SettingsSection>
    </SettingsPageContainer>
  );
}

function withClientSettings(settings: Partial<typeof DEFAULT_CLIENT_SETTINGS>): Disposable {
  __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, ...settings });
  return { [Symbol.dispose]: __resetClientSettingsPersistenceForTests };
}

it("hides a row into Hidden settings with its real control, and unhides it back", async () => {
  using _settings = withClientSettings({});
  await using screen = await render(<Page />);
  const section = screen.getByRole("heading", { name: "Display", level: 2 });

  await screen.getByRole("button", { name: "Hide Time format" }).click();
  const hiddenToggle = screen.getByRole("button", { name: "Hidden settings (1)" });
  await expect.element(hiddenToggle).toBeVisible();
  await expect.element(screen.getByText("Time format", { exact: true })).not.toBeVisible();
  expect(getClientSettings().settingsHiddenRows).toEqual(["time-format"]);

  await hiddenToggle.click();
  await expect.element(screen.getByRole("switch", { name: "Time format switch" })).toBeVisible();
  const hiddenSection = screen.getByRole("region", { name: "Hidden settings" });
  expect(hiddenSection.element().contains(screen.getByText("Time format").element())).toBe(true);

  await screen.getByRole("button", { name: "Unhide Time format" }).click();
  await expect.element(hiddenSection).not.toBeInTheDocument();
  await expect.element(screen.getByText("Time format", { exact: true })).toBeVisible();
  expect(
    section.element().closest("section")?.contains(screen.getByText("Time format").element()),
  ).toBe(true);
  expect(getClientSettings().settingsHiddenRows).toEqual([]);
});

it("drops a section whose rows are all hidden and keeps unknown ids", async () => {
  using _settings = withClientSettings({
    settingsHiddenRows: ["from-another-build", "time-format", "chat-width"],
  });
  await using screen = await render(<Page />);

  await expect.element(screen.getByRole("button", { name: "Hidden settings (2)" })).toBeVisible();
  await expect.element(screen.getByText("Display", { exact: true })).not.toBeVisible();

  await screen.getByRole("button", { name: "Hidden settings (2)" }).click();
  await screen.getByRole("button", { name: "Unhide Chat width" }).click();
  await expect.element(screen.getByText("Display", { exact: true })).toBeVisible();
  expect(getClientSettings().settingsHiddenRows).toEqual(["from-another-build", "time-format"]);
});

it("opens Hidden settings for a search jump to a hidden row", async () => {
  using _settings = withClientSettings({ settingsHiddenRows: ["time-format"] });
  await using screen = await render(<Page />, { router: "/#time-format" });

  const row = screen.getByText("Time format", { exact: true });
  await expect.element(row).toBeVisible();
  expect(document.activeElement?.contains(row.element())).toBe(true);
});

it("stars a row in place and marks it", async () => {
  using _settings = withClientSettings({});
  await using screen = await render(<Page />);

  await screen.getByRole("button", { name: "Star Chat width" }).click();
  const unstar = screen.getByRole("button", { name: "Unstar Chat width" });
  await expect.element(unstar).toHaveAttribute("aria-pressed", "true");
  expect(unstar.element().closest("[data-slot=settings-row]")?.hasAttribute("data-starred")).toBe(
    true,
  );
  expect(getClientSettings().settingsStarred).toEqual(["chat-width"]);
});
