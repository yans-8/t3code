import { describe, expect, it } from "vite-plus/test";

import { changedFilesCard, replyImagePaths, taskProgress } from "./replyCards.ts";

const file = (path: string, additions: number, deletions: number) => ({
  path,
  kind: "modified",
  additions,
  deletions,
});

describe("changedFilesCard", () => {
  it("lists the most-changed files first with bar shares against the widest", () => {
    const card = changedFilesCard({
      files: [
        file("apps/mobile/src/needsYou.ts", 141, 0),
        file("apps/mobile/src/DuoTabRail.tsx", 184, 12),
        file("README.md", 2, 1),
      ],
    });
    expect(card?.files.map((row) => row.name)).toEqual([
      "DuoTabRail.tsx",
      "needsYou.ts",
      "README.md",
    ]);
    expect(card?.files[0]).toMatchObject({
      path: "apps/mobile/src/DuoTabRail.tsx",
      folder: "apps/mobile/src",
      additionShare: 184 / 196,
      deletionShare: 12 / 196,
    });
    expect(card?.files[2]?.folder).toBe("");
    expect(card?.totals).toEqual({ count: 3, additions: 327, deletions: 13 });
    expect(card?.hiddenCount).toBe(0);
  });

  it("counts files past the limit and past the checkpoint's kept prefix as hidden", () => {
    const files = Array.from({ length: 8 }, (_, index) => file(`src/f${index}.ts`, index + 1, 0));
    const card = changedFilesCard({
      files,
      filesTotal: { count: 20, additions: 500, deletions: 40 },
    });
    expect(card?.files).toHaveLength(6);
    expect(card?.hiddenCount).toBe(14);
    expect(card?.totals).toEqual({ count: 20, additions: 500, deletions: 40 });
  });

  it("names repository files from the thread folder", () => {
    const card = changedFilesCard({
      files: [],
      repositories: [
        {
          scopeId: "scope" as never,
          name: "t3code",
          repositoryPath: "/work/t3code",
          cwd: "/work/t3code",
          relativePath: "t3code",
          files: [file("src/a.ts", 3, 1)],
          baselineMissing: false,
        },
      ],
    });
    expect(card?.files[0]?.path).toBe("t3code/src/a.ts");
  });

  it("gives no card when the turn changed nothing", () => {
    expect(changedFilesCard({ files: [] })).toBeNull();
  });
});

describe("replyImagePaths", () => {
  it("reads local image paths with spaces as the reply renders them", () => {
    const spaced = "/Users/yan/Session Work/T3 shots/after.png";
    // Embedded, so it renders in the reply and no fragment of it becomes a thumbnail.
    expect(replyImagePaths(`![shot](${spaced})`)).toEqual([]);
    expect(replyImagePaths(`![shot](<${spaced}>)`)).toEqual([]);
    expect(replyImagePaths(`See [the shot](${spaced}).`)).toEqual([spaced]);
    expect(replyImagePaths("![remote](https://example.com/a.png) and /tmp/b.png")).toEqual([
      "/tmp/b.png",
    ]);
  });

  it("collects local image paths from code spans, links and plain text in order", () => {
    expect(
      replyImagePaths(
        [
          "Captured `/tmp/shots/home.png` and [the sheet](/tmp/shots/sheet.jpg).",
          "Also saved to /Users/yan/Desktop/after.webp.",
          "Relative: `artifacts/run-1/diff.png:12`",
        ].join("\n"),
      ),
    ).toEqual([
      "/tmp/shots/home.png",
      "/tmp/shots/sheet.jpg",
      "/Users/yan/Desktop/after.webp",
      "artifacts/run-1/diff.png",
    ]);
  });

  it("leaves out embedded images, web images, bare names, home paths and code blocks", () => {
    expect(
      replyImagePaths(
        [
          "![shot](/tmp/embedded.png)",
          "Mentioned again: `/tmp/embedded.png`",
          "See https://example.com/a/b.png and `logo.png` and `~/Desktop/x.png`.",
          "```",
          "cp /tmp/in-code.png /tmp/out.png",
          "```",
          "Real one: file:///tmp/real%20shot.png is spaced so skipped; /tmp/ok.PNG is kept",
        ].join("\n"),
      ),
    ).toEqual(["/tmp/ok.PNG"]);
  });

  it("dedupes and stops at the limit", () => {
    const text = Array.from({ length: 12 }, (_, index) => `\`/tmp/s${index % 10}.png\``).join(" ");
    expect(replyImagePaths(text)).toHaveLength(8);
    expect(replyImagePaths("`/tmp/a.png` `/tmp/a.png`")).toEqual(["/tmp/a.png"]);
  });

  it("returns nothing for a reply with no image extension", () => {
    expect(replyImagePaths("Updated `src/app.ts`.")).toEqual([]);
  });
});

describe("taskProgress", () => {
  it("counts done of total and names the running step", () => {
    expect(
      taskProgress([
        { text: "Read", status: "completed" },
        { text: "Build", status: "running" },
        { text: "Test", status: "pending" },
      ]),
    ).toEqual({ done: 1, total: 3, current: "Build" });
  });

  it("falls back to the next pending step, then to none", () => {
    expect(taskProgress([{ text: "Test", status: "pending" }])?.current).toBe("Test");
    expect(taskProgress([{ text: "Test", status: "completed" }])).toEqual({
      done: 1,
      total: 1,
      current: null,
    });
    expect(taskProgress([])).toBeNull();
  });
});
