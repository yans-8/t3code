import {
  EnvironmentId,
  type ModelPreset,
  type Playbook,
  ProjectId,
  ProviderInstanceId,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  movePlaybook,
  playbookIssues,
  playbookLaunchMode,
  replacePlaybook,
  resolvePlaybookTarget,
  TIDY_REVIEW_PLAYBOOK,
} from "./playbooks.ts";

const local = EnvironmentId.make("local");
const remote = EnvironmentId.make("remote");
const atlas = ProjectId.make("atlas");
const site = ProjectId.make("site");

const projects = [
  { id: atlas, environmentId: local, archivedAt: null },
  { id: site, environmentId: remote, archivedAt: null },
  { id: ProjectId.make("old"), environmentId: local, archivedAt: "2026-01-01T00:00:00.000Z" },
];

const preset = (id: string): ModelPreset => ({
  id,
  name: id,
  modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-terra" },
});
const presets: Record<string, ReadonlyArray<ModelPreset>> = {
  local: [preset("quick"), preset("deep")],
  remote: [preset("deep")],
};
const presetsFor = (environmentId: EnvironmentId) => presets[environmentId] ?? [];

const playbook = (overrides: Partial<Playbook> = {}): Playbook => ({
  id: "atlas",
  name: "Start Atlas",
  message: "start atlas",
  send: true,
  ...overrides,
});

describe("resolvePlaybookTarget", () => {
  it("uses the playbook's project and that environment's preset", () => {
    expect(
      resolvePlaybookTarget({
        playbook: playbook({
          project: { environmentId: remote, projectId: site },
          presetId: "deep",
        }),
        projects,
        currentProjectRef: { environmentId: local, projectId: atlas },
        presetsFor,
      }),
    ).toEqual({ projectRef: { environmentId: remote, projectId: site }, preset: preset("deep") });
  });

  it("falls back to the current project and model when either was removed", () => {
    const current = { environmentId: local, projectId: atlas };
    expect(
      resolvePlaybookTarget({
        playbook: playbook({
          project: { environmentId: local, projectId: ProjectId.make("old") },
          presetId: "gone",
        }),
        projects,
        currentProjectRef: current,
        presetsFor,
      }),
    ).toEqual({ projectRef: current, preset: null });
  });

  it("looks the preset up where the thread lands, not where it was picked", () => {
    expect(
      resolvePlaybookTarget({
        playbook: playbook({ presetId: "quick" }),
        projects,
        currentProjectRef: { environmentId: remote, projectId: site },
        presetsFor,
      }).preset,
    ).toBeNull();
  });

  it("has nowhere to go without a project of its own or a current one", () => {
    expect(
      resolvePlaybookTarget({
        playbook: playbook({ presetId: "quick" }),
        projects,
        currentProjectRef: null,
        presetsFor,
      }),
    ).toEqual({ projectRef: null, preset: null });
  });
});

describe("playbookIssues", () => {
  it("flags only references that were set and no longer resolve", () => {
    expect(playbookIssues(playbook(), projects, presets.local!)).toEqual({
      projectMissing: false,
      presetMissing: false,
    });
    expect(
      playbookIssues(
        playbook({
          presetId: "gone",
          project: { environmentId: local, projectId: ProjectId.make("old") },
        }),
        projects,
        presets.local!,
      ),
    ).toEqual({ projectMissing: true, presetMissing: true });
  });
});

describe("playbookLaunchMode", () => {
  it("sends only a message that has text", () => {
    expect(playbookLaunchMode({ send: true, message: "start atlas" })).toBe("send");
    expect(playbookLaunchMode({ send: true, message: "  \n" })).toBe("focus");
    expect(playbookLaunchMode({ send: false, message: "deal teaser for " })).toBe("focus");
  });
});

describe("playbook list edits", () => {
  const a = playbook({ id: "a" });
  const b = playbook({ id: "b" });
  const c = playbook({ id: "c" });

  it("moves within bounds and leaves the ends in place", () => {
    expect(movePlaybook([a, b, c], "c", -1).map((entry) => entry.id)).toEqual(["a", "c", "b"]);
    expect(movePlaybook([a, b, c], "a", -1)).toEqual([a, b, c]);
    expect(movePlaybook([a, b, c], "c", 1)).toEqual([a, b, c]);
    expect(movePlaybook([a, b, c], "missing", 1)).toEqual([a, b, c]);
  });

  it("replaces by id", () => {
    const renamed = { ...b, name: "Call follow-up" };
    expect(replacePlaybook([a, b, c], renamed)).toEqual([a, renamed, c]);
  });
});

describe("TIDY_REVIEW_PLAYBOOK", () => {
  it("sends the tidy-threads review in the current project on its current model", () => {
    const target = resolvePlaybookTarget({
      playbook: TIDY_REVIEW_PLAYBOOK,
      projects,
      currentProjectRef: { environmentId: remote, projectId: site },
      presetsFor: () => [preset("fast")],
    });
    expect(target).toEqual({
      projectRef: { environmentId: remote, projectId: site },
      preset: null,
    });
    expect(playbookLaunchMode(TIDY_REVIEW_PLAYBOOK)).toBe("send");
    expect(TIDY_REVIEW_PLAYBOOK.message).toContain("tidy-threads skill");
  });
});
