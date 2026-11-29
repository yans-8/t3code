import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import { collectAssistantCitations } from "@t3tools/shared/assistantCitations";

import "~/index.css";
import { render } from "../../../test/render";
import { ComposerHandleContext } from "../../composerHandleContext";
import type { ChatComposerHandle } from "./ChatComposer";
import { MarkdownTable } from "./MarkdownTable";
import { QuoteReplySourceContext } from "./quoteReply";
import { findAssistantCitationSourceAnchor } from "../../lib/assistantTextSelection";

function table() {
  return (
    <MarkdownTable>
      <thead>
        <tr>
          <th>Brand</th>
          <th>Status</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td>Acme</td>
          <td>Waiting on invoice</td>
        </tr>
        <tr>
          <td>Globex</td>
          <td>Ready</td>
        </tr>
      </tbody>
    </MarkdownTable>
  );
}

describe("table row replies", () => {
  it("quotes the hovered row into the composer", async () => {
    const prependText = vi.fn(() => true);
    const composerRef = { current: { prependText } as unknown as ChatComposerHandle };
    await using screen = await render(
      <ComposerHandleContext value={composerRef}>
        <QuoteReplySourceContext value>{table()}</QuoteReplySourceContext>
      </ComposerHandleContext>,
      { router: false },
    );

    await userEvent.hover(screen.getByText("Globex"));
    await userEvent.click(screen.getByRole("button", { name: "Reply quoting this row" }));
    expect(prependText).toHaveBeenCalledWith("> Brand: Globex · Status: Ready\n\n");
  });

  it("offers no row reply outside an assistant reply", async () => {
    const composerRef = { current: { prependText: vi.fn() } as unknown as ChatComposerHandle };
    await using screen = await render(
      <ComposerHandleContext value={composerRef}>{table()}</ComposerHandleContext>,
      { router: false },
    );

    await userEvent.hover(screen.getByText("Globex"));
    await expect
      .element(screen.getByRole("button", { name: "Reply quoting this row" }))
      .not.toBeInTheDocument();
  });

  it("links a quoted row back to that row in the source reply", async () => {
    const prependText = vi.fn((_text: string) => true);
    const composerRef = { current: { prependText } as unknown as ChatComposerHandle };
    await using screen = await render(
      <ComposerHandleContext value={composerRef}>
        <div data-assistant-citation-viewport>
          <div
            data-assistant-citation-source="reply-1"
            data-assistant-citation-thread="thread-1"
            data-assistant-citation-environment="environment-1"
          >
            <QuoteReplySourceContext value>{table()}</QuoteReplySourceContext>
          </div>
        </div>
      </ComposerHandleContext>,
      { router: false },
    );

    await userEvent.hover(screen.getByText("Globex"));
    await userEvent.click(screen.getByRole("button", { name: "Reply quoting this row" }));
    const draft = prependText.mock.calls[0]?.[0];
    expect(draft).toContain("> Brand: Globex · Status: Ready");
    const citation = collectAssistantCitations(draft ?? "")[0]?.citation;
    expect(citation).toMatchObject({ messageId: "reply-1", text: "Globex\nReady" });
    expect(
      citation && findAssistantCitationSourceAnchor(document, citation)?.range.toString(),
    ).toBe("GlobexReady");
  });
});
