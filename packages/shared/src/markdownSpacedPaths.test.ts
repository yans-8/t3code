import { describe, expect, it } from "vite-plus/test";

import {
  hasSpacedLocalPathDestination,
  wrapSpacedLocalPathDestinations,
} from "./markdownSpacedPaths.ts";

const wrapped = (text: string) => wrapSpacedLocalPathDestinations(text)?.source ?? null;

describe("wrapSpacedLocalPathDestinations", () => {
  it("wraps absolute local image and link paths that contain spaces", () => {
    expect(wrapped("![shot](/Users/me/Session Work/T3 shots/x.png)")).toBe(
      "![shot](</Users/me/Session Work/T3 shots/x.png>)",
    );
    expect(wrapped("See [notes](~/My Notes/a.md) and [doc](C:\\My Docs\\b.md).")).toBe(
      "See [notes](<~/My Notes/a.md>) and [doc](<C:\\My Docs\\b.md>).",
    );
    expect(wrapped("[it's](/Users/me/Yan's Files/a b.pdf)")).toBe(
      "[it's](</Users/me/Yan's Files/a b.pdf>)",
    );
  });

  it("leaves paths without spaces, URLs, relative paths, titles and code alone", () => {
    for (const text of [
      "![shot](/Users/me/SessionWork/x.png)",
      "![remote](https://example.com/a b.png) [web](https://example.com/x)",
      "[rel](docs/a b.md)",
      '![t](/Users/me/a b/c.png "Title")',
      "![p](/Users/me/a (b)/c.png)",
      "`![code](/Users/me/a b/c.png)`",
      "![open](/Users/me/a b/c.png",
    ]) {
      expect(wrapped(text), text).toBeNull();
    }
    expect(hasSpacedLocalPathDestination("![shot](https://x.dev/a.png)")).toBe(false);
  });

  it("skips offsets the caller marks as code and maps offsets back", () => {
    const text = "```\n![a](/x y/a.png)\n```\n![b](/x y/b.png) after";
    const fence = text.indexOf("```", 3) + 3;
    const result = wrapSpacedLocalPathDestinations(text, (offset) => offset < fence)!;
    expect(result.source).toBe("```\n![a](/x y/a.png)\n```\n![b](</x y/b.png>) after");
    const after = result.source.indexOf("after");
    expect(result.toOriginal(after)).toBe(text.indexOf("after"));
    expect(result.toOriginal(result.source.indexOf("![b]"))).toBe(text.indexOf("![b]"));
  });
});
