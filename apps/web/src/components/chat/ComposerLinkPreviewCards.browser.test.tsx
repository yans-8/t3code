import { expect, it } from "vite-plus/test";

import { render } from "../../../test/render";
import { OrchestrationMessageContext } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { buildMessageContext } from "../../lib/composerContextRecords";
import { appendLinkPreviews, publicLinkCardsForSend } from "../../lib/linkPreview";
import { readSendableLinkPreviews, useLinkPreviewStore } from "../../lib/linkPreviewStore";
import { SharedTooltipProvider } from "../ui/shared-tooltip";
import { ComposerLinkPreviewCards, SentPublicLinkCards } from "./ComposerLinkPreviewCards";

it("shows a small thumbnail and keeps the domain-only card compact", async () => {
  const draftKey = "public-link-preview";
  const url = "https://example.com/article";
  const fallback = "https://example.org/";
  useLinkPreviewStore.setState({
    byDraft: {
      [draftKey]: [
        {
          url,
          dismissed: false,
          token: {},
          status: "ready",
          preview: {
            url,
            source: "web",
            title: "Article title",
            siteName: "Example",
            summary: "A short description from the publisher.",
            thumbnail:
              "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==",
            displayOnly: true,
            people: [],
            when: null,
            messages: [],
          },
        },
        {
          url: fallback,
          dismissed: false,
          token: {},
          status: "ready",
          preview: {
            url: fallback,
            source: "web",
            title: "example.org",
            siteName: "example.org",
            summary: null,
            displayOnly: true,
            people: [],
            when: null,
            messages: [],
          },
        },
      ],
    },
  });
  await using screen = await render(
    <SharedTooltipProvider>
      <ComposerLinkPreviewCards draftKey={draftKey} prompt={`${url}\n${fallback}`} />
    </SharedTooltipProvider>,
  );
  expect(screen.container.querySelectorAll("[data-link-preview-card='ready']")).toHaveLength(2);
  const thumbnails = screen.container.querySelectorAll("img");
  expect(thumbnails).toHaveLength(1);
  expect(thumbnails[0]?.width).toBe(48);
  expect(thumbnails[0]?.height).toBe(48);
  expect(screen.getByText("example.org").elements()).toHaveLength(1);
});

it("renders the same card from saved message context after the draft is gone", async () => {
  const draftKey = "send-public-link-card";
  const url = "https://www.youtube.com/watch?v=HnUtw3IWT3k";
  const thumbnail =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==";
  const title = "Gemini 4 Neon beat GPT-6.2 and Claude in my 25-task AI benchmark";
  const prompt = `Did you consider this video?
${url}`;
  useLinkPreviewStore.setState({
    byDraft: {
      [draftKey]: [
        {
          url,
          dismissed: false,
          token: {},
          status: "ready",
          preview: {
            url,
            title,
            thumbnail,
            siteName: "YouTube",
            source: "web",
            displayOnly: true,
            people: [],
            when: null,
            messages: [],
            summary: "How I AI",
          },
        },
      ],
    },
  });
  const previews = readSendableLinkPreviews(draftKey, prompt);
  const context = buildMessageContext({
    terminalContexts: [],
    reviewComments: [],
    previewAnnotations: [],
    publicLinkCards: publicLinkCardsForSend(previews),
  });
  expect(appendLinkPreviews(prompt, previews)).toBe(prompt);
  const codec = Schema.toCodecJson(OrchestrationMessageContext);
  const saved = Schema.decodeUnknownSync(codec)(
    JSON.parse(JSON.stringify(Schema.encodeUnknownSync(codec)(context))),
  );
  useLinkPreviewStore.setState({ byDraft: {} });
  await using screen = await render(
    <SharedTooltipProvider>
      <SentPublicLinkCards cards={saved.publicLinkCards ?? []} />
    </SharedTooltipProvider>,
  );
  await expect.element(screen.getByText(title)).toBeVisible();
  expect(screen.container.querySelector("img")?.getAttribute("src")).toBe(thumbnail);
  expect(screen.getByRole("button", { name: "Remove link preview" }).elements()).toHaveLength(0);
});
