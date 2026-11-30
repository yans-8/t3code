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
          <ThreadTitleIcon key={title} title={title} preserveEmoji={false} />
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

  it("renders the original glyph for a preserved title emoji", async () => {
    await using screen = await render(<ThreadTitleIcon title="🌱 Research" preserveEmoji />);
    expect(screen.container.textContent).toBe("🌱");
    expect(screen.container.querySelector("img")).toBeNull();
  });
});
