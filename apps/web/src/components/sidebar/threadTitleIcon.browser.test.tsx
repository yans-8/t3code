import { describe, expect, it } from "vite-plus/test";
import { render } from "../../../test/render";
import { ThreadTitleIcon } from "./threadTitleIcon";

describe("ThreadTitleIcon", () => {
  it("loads the topic artwork within the sidebar slot", async () => {
    const topics = [
      ["Check Atlas", "plate"],
      ["Inbox", "mail"],
      ["iPhone compatibility", "mobile"],
      ["Voice sessions", "voice"],
      ["Photo library", "photos"],
      ["General conversation", "notes"],
    ] as const;
    await using screen = await render(
      <>
        {topics.map(([title]) => (
          <ThreadTitleIcon key={title} title={title} />
        ))}
      </>,
    );

    for (const [, subject] of topics) {
      const icon = screen.container.querySelector<HTMLImageElement>(
        `img[data-thread-title-icon="${subject}"]`,
      );
      expect(icon).not.toBeNull();
      await icon!.decode();
      expect(icon!.naturalWidth).toBeGreaterThan(0);
      expect(icon!.width).toBe(16);
      expect(icon!.height).toBe(16);
    }
  });

  it("renders the saved emoji as Twemoji, including variation selectors and flags", async () => {
    await using screen = await render(
      <>
        <ThreadTitleIcon title="🎬 Video Cleanup Review" />
        <ThreadTitleIcon title="☀️ Weekly Deals" />
        <ThreadTitleIcon title="🇺🇸 US Shipping" />
      </>,
    );

    for (const key of ["1f3ac", "2600", "1f1fa-1f1f8"]) {
      const artwork = screen.container.querySelector<SVGUseElement>(
        `svg[data-thread-title-icon="${key}"] use`,
      );
      expect(artwork).not.toBeNull();
      await expect.poll(() => artwork!.getBBox().width).toBeGreaterThan(0);
    }
  });

  it("uses a native glyph for a prefix absent from the Twemoji catalog", async () => {
    await using screen = await render(<ThreadTitleIcon title="◆ Research" />);
    expect(screen.container.querySelector('[data-thread-title-icon="search"]')).not.toBeNull();

    await using unknown = await render(<ThreadTitleIcon title="🚀‍🚀 Research" />);
    expect(unknown.container.textContent).toBe("🚀‍🚀");
  });
});
