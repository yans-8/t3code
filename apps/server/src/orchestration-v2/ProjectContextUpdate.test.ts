// oxlint-disable effecttsgo/node-builtin-import -- temporary filesystem fixtures.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { updateProjectContext } from "./ProjectContextUpdate.ts";

describe("project context update", () => {
  it("reviews without a destination and only requests one for a durable edit", async () => {
    await expect(
      updateProjectContext({
        path: null,
        conversation: "Thanks.",
        generate: async () => ({ edits: [] }),
      }),
    ).resolves.toMatchObject({ status: "unchanged", path: null });
    await expect(
      updateProjectContext({
        path: null,
        conversation: "Keep Apple as the default.",
        generate: async () => ({ edits: [{ before: "", after: "Apple is the default." }] }),
      }),
    ).resolves.toMatchObject({ status: "not_configured", path: null });
  });

  it("groups a long review into project decisions and removes exact duplicates", async () => {
    const t3 = { id: "t3", title: "T3", path: "/workspace/t3/CONTEXT.md" };
    const t3Notes = Array.from({ length: 100 }, (_, index) => ({
      text: `T3 update ${index + 1}.`,
      destination: t3.id,
      belongsInSourceProject: false,
    }));
    const result = await updateProjectContext({
      path: null,
      sourceProject: {
        id: "workspace",
        title: "Workspace",
        root: "/workspace",
        destinations: [t3],
      },
      conversation: "Previously: " + "Review notes. ".repeat(16_000) + "\n\nLatest: Device Lab.",
      generate: async (prompt) => ({
        edits: [],
        updates: prompt.includes("Latest:")
          ? [
              t3Notes[0]!,
              {
                text: "Device Lab needs an iOS host.",
                destination: "new:Device Lab",
                belongsInSourceProject: false,
              },
            ]
          : t3Notes,
      }),
    });
    expect(result).toMatchObject({
      status: "failed",
      updates: [t3Notes.map(({ text }) => text).join("\n\n"), "Device Lab needs an iOS host."],
      recommendedDestinations: ["t3", "new:Device Lab"],
    });
  });

  it("writes a proposed update and reports the file timestamp", async () => {
    const root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "t3-context-"));
    try {
      const path = NodePath.join(root, "CONTEXT.md");
      await NodeFSP.writeFile(path, "Existing facts\n");
      const result = await updateProjectContext({
        path,
        conversation: "New fact",
        generate: async () => ({ edits: [{ before: "", after: "New fact" }] }),
      });
      expect(result.status).toBe("updated");
      expect(await NodeFSP.readFile(path, "utf8")).toBe("Existing facts\nNew fact\n");
      expect(result.updatedAt).not.toBeNull();
    } finally {
      await NodeFSP.rm(root, { recursive: true, force: true });
    }
  });
  it("does not overwrite edits made during generation", async () => {
    const root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "t3-context-"));
    try {
      const path = NodePath.join(root, "CONTEXT.md");
      await NodeFSP.writeFile(path, "Before\n");
      await expect(
        updateProjectContext({
          path,
          conversation: "New facts",
          generate: async () => {
            await NodeFSP.writeFile(path, "Someone else's update\n");
            return { edits: [{ before: "Before", after: "Generated" }] };
          },
        }),
      ).rejects.toThrow("changed while");
      expect(await NodeFSP.readFile(path, "utf8")).toBe("Someone else's update\n");
    } finally {
      await NodeFSP.rm(root, { recursive: true, force: true });
    }
  });
  it("applies long conversations in order and commits only after every chunk succeeds", async () => {
    const root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "t3-context-"));
    try {
      const path = NodePath.join(root, "CONTEXT.md");
      await NodeFSP.writeFile(path, "Existing facts\n");
      const conversation = `First fact. ${"summary ".repeat(25_100)}\n\nLast fact.`;
      const generate = async (prompt: string) => {
        if (prompt.includes("Last fact.")) {
          expect(prompt).toContain("First fact preserved.");
          expect(await NodeFSP.readFile(path, "utf8")).toBe("Existing facts\n");
          return { edits: [{ before: "", after: "Last fact preserved." }] };
        }
        expect(prompt).toContain("First fact.");
        return { edits: [{ before: "", after: "First fact preserved." }] };
      };
      await expect(updateProjectContext({ path, conversation, generate })).resolves.toMatchObject({
        status: "updated",
      });
      expect(await NodeFSP.readFile(path, "utf8")).toBe(
        "Existing facts\nFirst fact preserved.\nLast fact preserved.\n",
      );
    } finally {
      await NodeFSP.rm(root, { recursive: true, force: true });
    }
  });
  it("leaves a document unchanged when nothing durable was found", async () => {
    const root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "t3-context-"));
    try {
      const path = NodePath.join(root, "CONTEXT.md");
      await NodeFSP.writeFile(path, "Existing\n");
      const result = await updateProjectContext({
        path,
        conversation: "Hello",
        generate: async () => ({ edits: [] }),
      });
      expect(result.status).toBe("unchanged");
      expect(await NodeFSP.readFile(path, "utf8")).toBe("Existing\n");
    } finally {
      await NodeFSP.rm(root, { recursive: true, force: true });
    }
  });

  it("keeps an unrelated edit made during generation and still saves", async () => {
    const root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "t3-context-"));
    try {
      const path = NodePath.join(root, "CONTEXT.md");
      await NodeFSP.writeFile(path, "## Decisions\nOld choice\n");
      const result = await updateProjectContext({
        path,
        conversation: "Switch the choice",
        generate: async () => {
          await NodeFSP.appendFile(path, "Another session's note\n");
          return { edits: [{ before: "Old choice", after: "New choice" }] };
        },
      });
      expect(result.status).toBe("updated");
      expect(await NodeFSP.readFile(path, "utf8")).toBe(
        "## Decisions\nNew choice\nAnother session's note\n",
      );
    } finally {
      await NodeFSP.rm(root, { recursive: true, force: true });
    }
  });
  it("does not fail when the file is touched and there is nothing to save", async () => {
    const root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "t3-context-"));
    try {
      const path = NodePath.join(root, "CONTEXT.md");
      await NodeFSP.writeFile(path, "Existing\n");
      const result = await updateProjectContext({
        path,
        conversation: "Hello",
        generate: async () => {
          await NodeFSP.utimes(path, 1_700_000_000, 1_900_000_000);
          return { edits: [] };
        },
      });
      expect(result.status).toBe("unchanged");
    } finally {
      await NodeFSP.rm(root, { recursive: true, force: true });
    }
  });
  it("matches an edit whose quoted text differs only in whitespace", async () => {
    const root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "t3-context-"));
    try {
      const path = NodePath.join(root, "CONTEXT.md");
      await NodeFSP.writeFile(path, "- Next step: ship the\n  sidebar (v2)\n");
      const result = await updateProjectContext({
        path,
        conversation: "Sidebar shipped",
        generate: async () => ({
          edits: [{ before: "Next step: ship the sidebar (v2)", after: "Sidebar shipped" }],
        }),
      });
      expect(result.status).toBe("updated");
      expect(await NodeFSP.readFile(path, "utf8")).toBe("- Sidebar shipped\n");
    } finally {
      await NodeFSP.rm(root, { recursive: true, force: true });
    }
  });
  it("asks once more when an edit does not match, then saves the corrected edit", async () => {
    const root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "t3-context-"));
    try {
      const path = NodePath.join(root, "CONTEXT.md");
      await NodeFSP.writeFile(path, "Status: waiting on review\n");
      const prompts: string[] = [];
      const result = await updateProjectContext({
        path,
        conversation: "Review done",
        generate: async (prompt) => {
          prompts.push(prompt);
          return prompts.length === 1
            ? { edits: [{ before: "Status: awaiting review", after: "Status: reviewed" }] }
            : { edits: [{ before: "Status: waiting on review", after: "Status: reviewed" }] };
        },
      });
      expect(result.status).toBe("updated");
      expect(prompts).toHaveLength(2);
      expect(prompts[1]).toContain('"Status: awaiting review"');
      expect(await NodeFSP.readFile(path, "utf8")).toBe("Status: reviewed\n");
    } finally {
      await NodeFSP.rm(root, { recursive: true, force: true });
    }
  });
});
