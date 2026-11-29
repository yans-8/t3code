import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ProviderInstanceId, RunId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  compareForkRunId,
  compareSideFinished,
  compareStartedAt,
  compareTagsOf,
  compareThreadTag,
  findComparePartner,
  resolveCompareKeep,
} from "@t3tools/client-runtime/personal/compare-models";

import {
  cancelComparePick,
  chooseCompareTarget,
  IDLE_COMPOSER_COMPARE,
  startComparePick,
} from "./compareModels";

const env = EnvironmentId.make("env");
const otherEnv = EnvironmentId.make("other");

function shell(
  id: string,
  tags: ReadonlyArray<string>,
  overrides: { environmentId?: EnvironmentId; archivedAt?: string; createdAt?: string } = {},
) {
  return {
    environmentId: overrides.environmentId ?? env,
    id: ThreadId.make(id),
    archivedAt: overrides.archivedAt ?? null,
    deletedAt: null,
    createdAt: overrides.createdAt ?? "2026-01-01T00:00:00.000Z",
    source: { tags },
  };
}

describe("compare tags", () => {
  it("reads only compare tags", () => {
    expect(compareTagsOf(["folder:x", compareThreadTag("g1"), "keep"])).toEqual(["compare:g1"]);
    expect(compareTagsOf(undefined)).toEqual([]);
  });
});

describe("composer compare state", () => {
  it("picks, chooses and cancels", () => {
    const picking = startComparePick(IDLE_COMPOSER_COMPARE);
    expect(picking).toEqual({ picking: true, target: null });
    const target = {
      selection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt" },
      label: "GPT",
    };
    expect(chooseCompareTarget(picking, target)).toEqual({ picking: false, target });
    expect(cancelComparePick(picking)).toEqual(IDLE_COMPOSER_COMPARE);
    expect(cancelComparePick(IDLE_COMPOSER_COMPARE)).toBe(IDLE_COMPOSER_COMPARE);
    const armed = chooseCompareTarget(picking, target);
    expect(cancelComparePick(startComparePick(armed))).toEqual(armed);
  });
});

describe("compareForkRunId", () => {
  it("forks from the latest completed run, skipping later failures", () => {
    const runs = [
      { id: RunId.make("r1"), status: "completed" as const, ordinal: 1 },
      { id: RunId.make("r2"), status: "completed" as const, ordinal: 2 },
      { id: RunId.make("r3"), status: "failed" as const, ordinal: 3 },
    ];
    expect(compareForkRunId(runs)).toBe("r2");
    expect(compareForkRunId([...runs].reverse())).toBe("r2");
  });

  it("has nothing to fork without a completed run", () => {
    expect(compareForkRunId([])).toBeNull();
    expect(
      compareForkRunId([{ id: RunId.make("r1"), status: "interrupted", ordinal: 1 }]),
    ).toBeNull();
  });
});

describe("findComparePartner", () => {
  const tag = compareThreadTag("g1");

  it("finds the one other live thread with the tag", () => {
    const a = shell("a", [tag]);
    const b = shell("b", [tag]);
    expect(findComparePartner(a, [a, b, shell("c", [])])).toBe(b);
    expect(findComparePartner(b, [a, b])).toBe(a);
  });

  it("ignores archived threads and other environments", () => {
    const a = shell("a", [tag]);
    expect(findComparePartner(a, [a, shell("b", [tag], { archivedAt: "2026-01-02" })])).toBeNull();
    expect(findComparePartner(a, [a, shell("b", [tag], { environmentId: otherEnv })])).toBeNull();
  });

  it("shows nothing for a tag shared by more than one other thread", () => {
    const a = shell("a", [tag]);
    expect(findComparePartner(a, [a, shell("b", [tag]), shell("c", [tag])])).toBeNull();
  });

  it("prefers the newest comparison", () => {
    const older = compareThreadTag("old");
    const a = shell("a", [older, tag]);
    const oldPartner = shell("b", [older], { createdAt: "2026-01-01T00:00:00.000Z" });
    const newPartner = shell("c", [tag], { createdAt: "2026-01-03T00:00:00.000Z" });
    expect(findComparePartner(a, [a, newPartner, oldPartner])).toBe(newPartner);
  });
});

describe("compareSideFinished", () => {
  const startedAt = "2026-01-02T00:00:00.000Z";
  const run = (completedAt: string | null) => ({
    runId: RunId.make("r"),
    status: "completed" as const,
    requestedAt: null,
    startedAt: null,
    completedAt,
    assistantMessageId: null,
  });
  const runtime = (activeRunId: RunId | null) => ({
    status: "idle" as const,
    activeRunId,
    providerInstanceId: ProviderInstanceId.make("codex"),
    providerName: null,
    lastError: null,
    updatedAt: startedAt,
  });

  it("waits for a turn that finished after the comparison started", () => {
    expect(compareSideFinished({ latestRun: null, runtime: null }, startedAt)).toBe(false);
    expect(
      compareSideFinished(
        { latestRun: run("2026-01-01T00:00:00.000Z"), runtime: runtime(null) },
        startedAt,
      ),
    ).toBe(false);
    expect(
      compareSideFinished(
        { latestRun: run("2026-01-03T00:00:00.000Z"), runtime: runtime(RunId.make("next")) },
        startedAt,
      ),
    ).toBe(false);
    expect(
      compareSideFinished(
        { latestRun: run("2026-01-03T00:00:00.000Z"), runtime: runtime(null) },
        startedAt,
      ),
    ).toBe(true);
  });

  it("starts when the newer thread of the pair was made", () => {
    expect(compareStartedAt({ createdAt: "2026-01-01" }, { createdAt: "2026-01-02" })).toBe(
      "2026-01-02",
    );
  });
});

describe("resolveCompareKeep", () => {
  const a = scopeThreadRef(env, ThreadId.make("a"));
  const b = scopeThreadRef(env, ThreadId.make("b"));

  it("keeping the thread on screen archives the other and closes its tab", () => {
    expect(resolveCompareKeep({ kept: a, other: b, onScreen: a })).toEqual({
      archive: b,
      navigateTo: null,
      closeTabIn: a,
    });
  });

  it("keeping the tab's thread opens it and archives the one on screen", () => {
    expect(resolveCompareKeep({ kept: b, other: a, onScreen: a })).toEqual({
      archive: a,
      navigateTo: b,
      closeTabIn: null,
    });
  });
});
