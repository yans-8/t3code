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

describe("sticky table headers", () => {
  it("follows vertical scrolling and stays aligned when scrolled sideways", async () => {
    await using screen = await render(
      <div className="chat-markdown" style={{ height: 200, width: 240, overflow: "auto" }}>
        <MarkdownTable style={{ minWidth: 600 }}>
          <thead>
            <tr>
              <th>First column</th>
              <th>Second column</th>
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: 25 }, (_, i) => (
              <tr key={i}>
                <td>{`Row ${i}`}</td>
                <td>Wide content that extends the table</td>
              </tr>
            ))}
          </tbody>
        </MarkdownTable>
        <div style={{ height: 300 }}>Following text</div>
      </div>,
      { router: false },
    );
    const scroller = screen.container.querySelector<HTMLElement>(".chat-markdown")!;
    const viewport = screen.container.querySelector<HTMLElement>(
      '[data-slot="scroll-area-viewport"]',
    )!;
    const sticky = screen.container.querySelector<HTMLElement>(
      '[aria-hidden="true"][inert] > div',
    )!;
    scroller.scrollTop = 150;
    scroller.dispatchEvent(new Event("scroll"));
    await vi.waitFor(() => expect(getComputedStyle(sticky).visibility).toBe("visible"));
    const original = viewport.querySelectorAll("th")[1]!;
    const copy = sticky.querySelectorAll("th")[1]!;
    viewport.scrollLeft = 40;
    expect(viewport.scrollLeft).toBeGreaterThan(0);
    viewport.dispatchEvent(new Event("scroll"));
    await vi.waitFor(() =>
      expect(
        Math.abs(copy.getBoundingClientRect().left - original.getBoundingClientRect().left),
      ).toBeLessThan(2),
    );
    scroller.scrollTop = scroller.scrollHeight;
    scroller.dispatchEvent(new Event("scroll"));
    await vi.waitFor(() => expect(getComputedStyle(sticky).visibility).toBe("hidden"));
  });
});
