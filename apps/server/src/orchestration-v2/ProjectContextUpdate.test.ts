// @effect-diagnostics nodeBuiltinImport:off -- temporary filesystem fixtures.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { updateProjectContext } from "./ProjectContextUpdate.ts";

describe("project context update", () => {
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
});
