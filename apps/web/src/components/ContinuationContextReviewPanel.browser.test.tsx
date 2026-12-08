import { ProjectId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import appCss from "../index.css?inline";
import { act, render } from "../../test/render";
import {
  openContinuationContextReview,
  queueContinuationContextReview,
} from "../continuationContextReviewStore";
import { ContinuationContextReviewPanel } from "./ContinuationContextReviewPanel";

it("requires a project for each update and retries with the same assignments", async () => {
  using cleanup = new DisposableStack();
  const styles = document.createElement("style");
  styles.textContent = appCss;
  document.head.append(styles);
  cleanup.defer(() => styles.remove());
  const atlas = ProjectId.make("atlas");
  const t3 = ProjectId.make("t3");
  const save = vi
    .fn()
    .mockResolvedValueOnce("The Atlas folder is unavailable.")
    .mockResolvedValueOnce(null);
  await using _screen = await render(<ContinuationContextReviewPanel threadKey="continuation" />);
  await act(() =>
    queueContinuationContextReview("continuation", {
      review: {
        updates: ["Add an Atlas project decision.", "Remember a T3 preference."],
        destinations: [
          { projectId: atlas, title: "Atlas", path: "/workspace/atlas/CONTEXT.md" },
          { projectId: t3, title: "T3", path: "/workspace/t3/CONTEXT.md" },
        ],
      },
      lockedChoices: null,
      save,
    }),
  );

  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  await expect.element(page.getByText("Review project updates")).not.toBeInTheDocument();
  await expect.element(page.getByText("Add an Atlas project decision.")).not.toBeInTheDocument();
  await act(() => openContinuationContextReview("continuation"));
  const saveButton = page.getByRole("button", { name: "Save and archive" });
  await expect.element(saveButton).toBeDisabled();
  await page.getByRole("combobox", { name: "Project for update 1" }).click();
  await page.getByRole("option", { name: /Atlas/ }).click();
  await expect.element(saveButton).toBeDisabled();
  await page.getByRole("combobox", { name: "Project for update 2" }).click();
  await page.getByRole("option", { name: /T3/ }).click();
  await saveButton.click();
  await expect
    .element(page.getByRole("alert"))
    .toHaveTextContent("The Atlas folder is unavailable.");
  await expect.element(page.getByRole("combobox", { name: "Project for update 1" })).toBeDisabled();

  await page.getByRole("button", { name: "Retry save" }).click();
  await expect
    .element(page.getByRole("heading", { name: "Review project updates" }))
    .not.toBeInTheDocument();
  expect(save.mock.calls).toEqual([[[atlas, t3]], [[atlas, t3]]]);
});

it("preselects existing destinations and clearly identifies new projects before approval", async () => {
  using cleanup = new DisposableStack();
  const styles = document.createElement("style");
  styles.textContent = appCss;
  document.head.append(styles);
  cleanup.defer(() => styles.remove());
  const atlas = ProjectId.make("atlas");
  const proposedProject = ProjectId.make("new:Device Lab");
  const save = vi.fn().mockResolvedValue(null);
  await using screen = await render(
    <ContinuationContextReviewPanel threadKey="routed-continuation" />,
  );
  await act(() =>
    queueContinuationContextReview("routed-continuation", {
      review: {
        updates: ["Save the Atlas decision.", "Save the Device Lab requirements."],
        recommendedDestinations: [atlas, proposedProject],
        destinations: [
          { projectId: atlas, title: "Atlas", path: "/workspace/atlas/CONTEXT.md" },
          { projectId: proposedProject, title: "Device Lab", path: "", createProject: true },
        ],
      },
      lockedChoices: null,
      save,
    }),
  );

  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  await expect.element(page.getByText("Review project updates")).not.toBeInTheDocument();
  await expect.element(page.getByText("Save the Atlas decision.")).not.toBeInTheDocument();
  await act(() => openContinuationContextReview("routed-continuation"));
  await expect
    .element(page.getByRole("combobox", { name: "Project for update 1" }))
    .toHaveTextContent("Atlas");
  await expect
    .element(page.getByText("T3 will create this project and save its context."))
    .toBeVisible();
  await page.getByRole("button", { name: "Review later" }).click();
  await expect.element(page.getByText("Save the Atlas decision.")).not.toBeInTheDocument();
  await screen.rerender(<ContinuationContextReviewPanel threadKey="unrelated" />);
  await expect
    .element(page.getByRole("heading", { name: "Review project updates" }))
    .not.toBeInTheDocument();
  await screen.rerender(<ContinuationContextReviewPanel threadKey="routed-continuation" />);
  await expect.element(page.getByText("Review project updates")).not.toBeInTheDocument();
  await act(() => openContinuationContextReview("routed-continuation"));
  const approve = page.getByRole("button", { name: "Create, save and archive" });
  await expect.element(approve).toBeEnabled();
  expect(save).not.toHaveBeenCalled();
  await approve.click();
  await expect
    .element(page.getByRole("heading", { name: "Review project updates" }))
    .not.toBeInTheDocument();
  expect(save.mock.calls).toEqual([[[atlas, proposedProject]]]);
});
