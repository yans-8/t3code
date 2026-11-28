import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useState } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { ComposerHandleContext } from "../../composerHandleContext";
import { AssistantSelectionToolbar } from "./AssistantSelectionToolbar";
import type { ChatComposerHandle } from "./ChatComposer";

const THREAD_REF = scopeThreadRef(EnvironmentId.make("env-1"), ThreadId.make("thread-1"));

function Harness() {
  const [viewport, setViewport] = useState<HTMLDivElement | null>(null);
  return (
    <div ref={setViewport}>
      <AssistantSelectionToolbar viewport={viewport} threadRef={THREAD_REF} onCite={() => true} />
      <div data-assistant-citation-source="message-1">
        <p>The first point worth answering</p>
        <p>A second point</p>
      </div>
    </div>
  );
}

describe("AssistantSelectionToolbar reply", () => {
  it("quotes the selection at the start of the composer", async () => {
    const prependText = vi.fn(() => true);
    const composerRef = { current: { prependText } as unknown as ChatComposerHandle };
    await using screen = await render(
      <ComposerHandleContext value={composerRef}>
        <Harness />
      </ComposerHandleContext>,
      { router: false },
    );

    await userEvent.tripleClick(screen.getByText("The first point worth answering"));
    await userEvent.click(page.getByRole("button", { name: "Reply quoting the selection" }));
    expect(prependText).toHaveBeenCalledWith("> The first point worth answering\n\n");
    await expect
      .element(page.getByRole("button", { name: "Reply quoting the selection" }))
      .not.toBeInTheDocument();
  });
});
