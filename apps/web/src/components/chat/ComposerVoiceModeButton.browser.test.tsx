import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";

import { render } from "../../../test/render";
import { SharedTooltipProvider } from "../ui/shared-tooltip";
import { ComposerVoiceModeButton } from "./ComposerVoiceModeButton";

it("keeps voice launch in More and the active stop control in the footer", async () => {
  const onToggle = vi.fn();
  const onSkipSpeaking = vi.fn();
  const renderVoice = (status: "off" | "speaking") => (
    <SharedTooltipProvider>
      <ComposerVoiceModeButton
        status={status}
        playbackStarted={status === "speaking"}
        onToggle={onToggle}
        onSkipSpeaking={onSkipSpeaking}
      />
    </SharedTooltipProvider>
  );
  await using screen = await render(renderVoice("off"));
  await expect
    .element(page.getByRole("menuitem", { name: "Start voice conversation" }))
    .not.toBeInTheDocument();
  await screen.getByRole("button", { name: "More voice options" }).click();
  await page.getByRole("menuitem", { name: "Start voice conversation" }).click();
  expect(onToggle).toHaveBeenCalledOnce();

  await screen.rerender(renderVoice("speaking"));
  await screen.getByRole("button", { name: "Stop reading the reply" }).click();
  await screen.getByRole("button", { name: "End voice conversation" }).click();
  expect(onSkipSpeaking).toHaveBeenCalledOnce();
  expect(onToggle).toHaveBeenCalledTimes(2);
});
