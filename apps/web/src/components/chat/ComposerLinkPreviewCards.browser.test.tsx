import { expect, it } from "vite-plus/test";

import { render } from "../../../test/render";
import { useLinkPreviewStore } from "../../lib/linkPreviewStore";
import { SharedTooltipProvider } from "../ui/shared-tooltip";
import { ComposerLinkPreviewCards } from "./ComposerLinkPreviewCards";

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
