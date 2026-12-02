import { describe, expect, it } from "@effect/vitest";

import { deriveAllClearActivity } from "./needs-you-all-clear";

type Thread = Parameters<typeof deriveAllClearActivity>[0][number] & { readonly id: string };

function thread(id: string, overrides: Partial<Thread> & { status?: string | null }): Thread {
  const { status = "completed", ...rest } = overrides;
  return {
    id,
    archivedAt: null,
    updatedAt: "2026-12-01T12:00:00.000Z",
    latestRun: status === null ? null : ({ status } as Thread["latestRun"]),
    ...rest,
  };
}

describe("deriveAllClearActivity", () => {
  it("splits working from finished threads, newest first", () => {
    const result = deriveAllClearActivity([
      thread("old-done", { updatedAt: "2026-12-01T08:00:00.000Z" }),
      thread("working-a", { status: "running", updatedAt: "2026-12-01T11:00:00.000Z" }),
      thread("new-done", { updatedAt: "2026-12-01T10:00:00.000Z" }),
      thread("working-b", { status: "queued", updatedAt: "2026-12-01T11:30:00.000Z" }),
    ]);

    expect(result.working.map((t) => t.id)).toEqual(["working-b", "working-a"]);
    expect(result.finished.map((t) => t.id)).toEqual(["new-done", "old-done"]);
  });

  it("leaves out archived threads and threads that never ran", () => {
    const result = deriveAllClearActivity([
      thread("archived", { archivedAt: "2026-12-01T09:00:00.000Z" }),
      thread("never-ran", { status: null }),
      thread("kept", {}),
    ]);

    expect([...result.working, ...result.finished].map((t) => t.id)).toEqual(["kept"]);
  });

  it("caps the finished list", () => {
    const threads = Array.from({ length: 9 }, (_, index) =>
      thread(`t${index}`, { updatedAt: `2026-12-01T0${index}:00:00.000Z` }),
    );

    expect(deriveAllClearActivity(threads).finished.map((t) => t.id)).toEqual([
      "t8",
      "t7",
      "t6",
      "t5",
    ]);
    expect(deriveAllClearActivity(threads, 2).finished).toHaveLength(2);
  });
});
