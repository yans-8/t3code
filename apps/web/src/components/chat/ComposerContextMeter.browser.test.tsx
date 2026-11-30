import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { render } from "../../../test/render";
import { TooltipProvider } from "../ui/tooltip";
import { ComposerContextMeter } from "./ComposerContextMeter";

it("keeps the resting ring quiet and discloses exact usage on demand", async () => {
  await using screen = await render(
    <TooltipProvider>
      <ComposerContextMeter
        usedTokens={280}
        maxTokens={1_000}
        autoCompactThreshold={null}
        onContinueInNewThread={null}
        continueDisabledReason={null}
      />
    </TooltipProvider>,
  );
  const meter = screen.getByRole("button", { name: "Context: 28% used" });
  await expect.element(meter).not.toHaveTextContent("28%");

  await userEvent.tab();
  await expect.element(meter).toHaveFocus();
  await userEvent.keyboard("{Enter}");
  const details = page.getByRole("dialog", { name: "Context: 28% used" });
  await expect.element(details.getByText("280 of 1,000 tokens", { exact: true })).toBeVisible();
});

it("keeps the warning visible and preserves the continue action", async () => {
  const onContinue = vi.fn();
  await using screen = await render(
    <TooltipProvider>
      <ComposerContextMeter
        usedTokens={850}
        maxTokens={1_000}
        autoCompactThreshold={null}
        onContinueInNewThread={onContinue}
        continueDisabledReason={null}
      />
    </TooltipProvider>,
  );
  const meter = screen.getByRole("button", { name: "Context: 85% used" });
  await expect.element(meter).toHaveTextContent("85%");
  await meter.click();
  await page.getByRole("menuitem", { name: "Continue in new thread" }).click();
  expect(onContinue).toHaveBeenCalledOnce();
});
