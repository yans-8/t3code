import { describe, expect, it } from "vite-plus/test";

import { describeLinkCard, replyLinkCards, selectLinkCards } from "./linkCards.ts";

const service = (url: string) => describeLinkCard(url)?.service;

describe("describeLinkCard", () => {
  it("recognizes Google files by their editor path", () => {
    expect(
      service("https://docs.google.com/presentation/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/edit"),
    ).toBe("google-slides");
    expect(
      service("https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/edit"),
    ).toBe("google-docs");
    expect(
      service(
        "https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/edit#gid=0",
      ),
    ).toBe("google-sheets");
    expect(service("https://docs.google.com/u/1/document/d/1AbCdEf/edit")).toBe("google-docs");
    expect(service("https://drive.google.com/file/d/1AbCdEfGhIjKlMnOp/view?usp=sharing")).toBe(
      "google-drive",
    );
    // An opaque file id is not a title.
    expect(
      describeLinkCard("https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/edit")
        ?.title,
    ).toBeNull();
  });

  it("recognizes Claude artifacts on both paths", () => {
    expect(service("https://claude.ai/artifact/4f6c2a1e-1b2c-4d5e-8f90-123456789abc")).toBe(
      "artifact",
    );
    expect(service("https://claude.ai/code/artifact/4f6c2a1e-1b2c-4d5e-8f90-123456789abc")).toBe(
      "artifact",
    );
    expect(service("https://claude.ai/chat/4f6c2a1e")).toBe("web");
  });

  it("reads GitHub pull requests, issues and repositories", () => {
    expect(describeLinkCard("https://github.com/pingdotgg/t3code/pull/123/files")).toEqual({
      url: "https://github.com/pingdotgg/t3code/pull/123/files",
      service: "github-pull",
      host: "github.com",
      title: "pingdotgg/t3code#123",
      repo: "pingdotgg/t3code",
      number: 123,
    });
    expect(describeLinkCard("https://github.com/o/r/issues/5")).toMatchObject({
      service: "github-issue",
      repo: "o/r",
      number: 5,
    });
    expect(describeLinkCard("https://github.com/o/r")).toMatchObject({
      service: "github",
      title: "o/r",
    });
  });

  it("recognizes hosted pages and media", () => {
    expect(describeLinkCard("https://oc-hub-yansim.vercel.app/")).toMatchObject({
      service: "vercel",
      title: "oc hub yansim",
    });
    expect(
      describeLinkCard(
        "https://www.notion.so/acme/Q1-Launch-Plan-0123456789abcdef0123456789abcdef",
      ),
    ).toMatchObject({ service: "notion", title: "Q1 Launch Plan" });
    expect(
      describeLinkCard("https://www.figma.com/design/AbC123xYz/Checkout-Redesign?node-id=1-2"),
    ).toMatchObject({ service: "figma", title: "Checkout Redesign" });
    expect(service("https://www.figma.com/file/AbC123xYz/Old-File")).toBe("figma");
    expect(
      describeLinkCard("https://www.loom.com/share/0123456789abcdef0123456789abcdef"),
    ).toMatchObject({ service: "loom", title: null });
    expect(service("https://www.youtube.com/watch?v=dQw4w9WgXcQ")).toBe("youtube");
    expect(service("https://youtu.be/dQw4w9WgXcQ")).toBe("youtube");
  });

  it("falls back to the domain and a readable path name", () => {
    expect(describeLinkCard("https://www.example.com/blog/shipping-rates-2027")).toMatchObject({
      service: "web",
      host: "example.com",
      title: "shipping rates 2027",
    });
    expect(describeLinkCard("https://example.com/")?.title).toBeNull();
  });

  it("prefers the link text unless it repeats the URL", () => {
    expect(
      describeLinkCard("https://docs.google.com/document/d/1Abc/edit", "Venchi pricing memo")
        ?.title,
    ).toBe("Venchi pricing memo");
    expect(
      describeLinkCard("https://example.com/a-page", "https://example.com/a-page")?.title,
    ).toBe("a page");
  });

  it("skips links that are not web pages", () => {
    expect(describeLinkCard("mailto:someone@example.com")).toBeNull();
    expect(describeLinkCard("/Users/yan/file.ts")).toBeNull();
    expect(describeLinkCard("https://user:secret@example.com/")).toBeNull();
  });
});

describe("selectLinkCards", () => {
  it("dedupes, skips numbered source markers and caps at three", () => {
    const cards = selectLinkCards([
      { url: "https://github.com/o/r/pull/1" },
      { url: "https://github.com/o/r/pull/1", label: "the PR" },
      { url: "https://example.com/source", label: "[2]" },
      { url: "https://youtu.be/a" },
      { url: "mailto:x@example.com" },
      { url: "https://notion.so/Plan" },
      { url: "https://loom.com/share/abc" },
    ]);
    expect(cards.map((card) => card.url)).toEqual([
      "https://github.com/o/r/pull/1",
      "https://youtu.be/a",
      "https://notion.so/Plan",
    ]);
  });
});

describe("replyLinkCards", () => {
  it("cards links that stand on their own line, written or bare, skipping code and sources", () => {
    const cards = replyLinkCards(
      [
        "[The deck](https://docs.google.com/presentation/d/1AbCdEf/edit)",
        "",
        "**https://github.com/pingdotgg/t3code/pull/412**",
        "",
        "- [Revenue timeline](https://oc-atlas.vercel.app/revenue).",
        "",
        "[1](https://example.com/source)",
        "",
        "```",
        "https://example.com/fenced",
        "```",
      ].join("\n"),
    );
    expect(cards.map((card) => [card.service, card.title])).toEqual([
      ["google-slides", "The deck"],
      ["github-pull", "pingdotgg/t3code#412"],
      ["vercel", "Revenue timeline"],
    ]);
  });

  it("leaves links that sit beside their context inline", () => {
    expect(
      replyLinkCards(
        [
          "Opened [the deck](https://docs.google.com/presentation/d/1AbCdEf/edit) for you.",
          "",
          "It's at **https://oc-atlas.vercel.app/revenue**.",
          "",
          "| Where | What to buy |",
          "|---|---|",
          "| Doors | Brush sweeps, $19.99 [Amazon](https://amazon.com/dp/B0EXAMPLE) |",
          "",
          "- Foam gasket: [Amazon](https://amazon.com/dp/B0OTHER)",
          "",
          "[One](https://example.com/a) and [two](https://example.com/b)",
        ].join("\n"),
      ),
    ).toEqual([]);
  });

  it("returns nothing without a web link", () => {
    expect(replyLinkCards("No links here.")).toEqual([]);
  });
});
