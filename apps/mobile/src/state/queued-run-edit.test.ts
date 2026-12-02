import { describe, expect, it, vi } from "vite-plus/test";
import { Atom } from "effect/reactivity";
import {
  ATTACHMENT_ONLY_BOOTSTRAP_PROMPT,
  restoreAttachmentOnlyBootstrapPrompt,
} from "@t3tools/shared/composerContextReferences";
import {
  ChatAttachmentId,
  ComposerContextId,
  MessageId,
  EnvironmentId,
  ThreadId,
  ProviderInstanceId,
  RunId,
  type ChatAttachment,
  type OrchestrationMessageContext,
} from "@t3tools/contracts";

import { selectThreadModel, threadModelChangeAtom } from "./thread-model-selection";
import { scopedThreadKey } from "../lib/scopedEntities";
import { appAtomRegistry } from "./atom-registry";
import {
  activeComposerDraftKey,
  startQueuedRunEditSave,
  beginQueuedRunEdit,
  getQueuedRunEdit,
  queuedEditDraftKey,
  removeQueuedRunEditAttachment,
  resolveQueuedEditPayload,
  type QueuedRunEdit,
} from "./queued-run-edit";
import { threadComposerErrorsAtom } from "./thread-composer-error";
import {
  composerDraftsAtom,
  flushComposerDrafts,
  getComposerDraftSnapshot,
  setComposerDraftText,
  waitForComposerDraftsLoaded,
} from "./use-composer-drafts";

vi.mock("../components/ui/Dialog", () => ({ alert: vi.fn() }));
const modelCommand = vi.hoisted(() => ({
  run: vi.fn(),
  inScope: false,
  supportsNextModelSelection: false,
}));
vi.mock("@t3tools/client-runtime/state/runtime", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@t3tools/client-runtime/state/runtime")>()),
  runAtomCommand: modelCommand.run,
}));
vi.mock("./session", () => ({ readEnvironmentScope: () => modelCommand.inScope }));
vi.mock("./server", () => ({
  serverEnvironment: {
    configValueAtom: () =>
      Atom.make({
        environment: {
          capabilities: modelCommand.supportsNextModelSelection
            ? { threadNextModelSelection: true }
            : {},
        },
      }),
  },
}));
vi.mock("./threads", () => ({
  environmentThreadShells: {
    threadShellAtom: () =>
      Atom.make({ modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "sol" } }),
  },
  threadEnvironment: { setModelSelection: {} },
}));

vi.mock("expo-file-system", () => ({
  Directory: class {
    create() {}
  },
  File: class {
    exists = false;
    create() {}
    write() {}
    moveSync() {}
  },
  Paths: { document: { uri: "file:///documents" } },
}));

const image = (id: string): ChatAttachment => ({
  type: "image",
  id: ChatAttachmentId.make(id),
  name: `${id}.png`,
  mimeType: "image/png",
  sizeBytes: 10,
});

function edit(attachments: ReadonlyArray<ChatAttachment>): QueuedRunEdit {
  return {
    runId: RunId.make("run-1"),
    messageId: MessageId.make("message-1"),
    originalText: "original",
    existingAttachments: attachments,
  };
}

function context(attachmentIds: ReadonlyArray<string>): OrchestrationMessageContext {
  return {
    version: 1,
    records: attachmentIds.map((attachmentId, index) => ({
      version: 1,
      kind: "image",
      contextId: ComposerContextId.make(`ctx-${index}`),
      label: `${attachmentId}.png`,
      attachmentId,
      name: `${attachmentId}.png`,
      mimeType: "image/png",
      sizeBytes: 10,
    })),
  };
}

describe("resolveQueuedEditPayload", () => {
  it("resends the kept server attachments ahead of the newly uploaded ones", () => {
    const payload = resolveQueuedEditPayload({
      edit: edit([image("kept")]),
      draftContext: undefined,
      draftAttachments: [{ id: "draft-1" }],
      uploaded: [image("uploaded")],
    });

    expect(payload.attachments.map((attachment) => attachment.id)).toEqual(["kept", "uploaded"]);
  });

  it("rebinds context records from the draft's ids to the uploaded ones", () => {
    const payload = resolveQueuedEditPayload({
      edit: edit([]),
      draftContext: context(["draft-1"]),
      draftAttachments: [{ id: "draft-1" }],
      uploaded: [image("uploaded")],
    });

    expect(payload.context?.records).toEqual([
      expect.objectContaining({ attachmentId: "uploaded" }),
    ]);
  });

  it("replaces saved public cards even when an edit leaves no context records", () => {
    const card = { url: "https://youtu.be/HnUtw3IWT3k", title: "Video", summary: null };
    const contextWithCard: OrchestrationMessageContext = {
      version: 1,
      records: [],
      publicLinkCards: [card],
    };
    const input = {
      edit: { ...edit([]), context: contextWithCard },
      draftAttachments: [],
      uploaded: [],
    };
    expect(resolveQueuedEditPayload({ ...input, draftContext: contextWithCard }).context).toEqual(
      contextWithCard,
    );
    expect(resolveQueuedEditPayload({ ...input, draftContext: undefined }).context).toEqual({
      version: 1,
      records: [],
    });
  });

  it("drops the record of an attachment the user removed", () => {
    const payload = resolveQueuedEditPayload({
      edit: edit([image("kept")]),
      draftContext: context(["kept", "gone"]),
      draftAttachments: [],
      uploaded: [],
    });

    expect(payload.attachments.map((attachment) => attachment.id)).toEqual(["kept"]);
    expect(payload.context?.records).toEqual([expect.objectContaining({ attachmentId: "kept" })]);
  });
});

describe("beginQueuedRunEdit", () => {
  it.each(["", "Ultrathink:\n"])(
    "opens attachment-only edits without the placeholder and treats them as untouched (%j)",
    (prefix) => {
      const threadKey = `env-exit:attachment-only-${prefix.length}`;
      const original = {
        ...edit([image("kept")]),
        originalText: prefix + ATTACHMENT_ONLY_BOOTSTRAP_PROMPT,
      };
      const runs = Atom.make<ReadonlyArray<{ readonly id: RunId; readonly status: string }> | null>(
        [{ id: original.runId, status: "queued" }],
      );
      beginQueuedRunEdit(threadKey, original, runs);
      const draft = getComposerDraftSnapshot(queuedEditDraftKey(threadKey, original.runId));
      expect(draft.text).toBe(prefix.trimEnd());
      expect(
        restoreAttachmentOnlyBootstrapPrompt(draft.text, original.existingAttachments.length > 0),
      ).toBe(original.originalText);
      expect(getQueuedRunEdit(threadKey)).toEqual({ ...original, originalText: prefix.trimEnd() });
      appAtomRegistry.set(runs, [{ id: original.runId, status: "running" }]);
      expect(getQueuedRunEdit(threadKey)).toBeNull();
      expect(appAtomRegistry.get(threadComposerErrorsAtom)[threadKey]?.message).toBeUndefined();
    },
  );

  it("silently drops an untouched edit when its run starts", () => {
    const threadKey = "env-exit:thread-untouched";
    const runId = RunId.make("run-1");
    const runs = Atom.make<ReadonlyArray<{ readonly id: RunId; readonly status: string }> | null>([
      { id: runId, status: "queued" },
    ]);
    beginQueuedRunEdit(threadKey, edit([]), runs);

    appAtomRegistry.set(runs, [{ id: runId, status: "running" }]);

    expect(getQueuedRunEdit(threadKey)).toBeNull();
    expect(getComposerDraftSnapshot(threadKey).text).toBe("");
    expect(getComposerDraftSnapshot(queuedEditDraftKey(threadKey, runId)).text).toBe("");
    expect(appAtomRegistry.get(threadComposerErrorsAtom)[threadKey]?.message).toBeUndefined();
  });

  it("recovers text after a server attachment was removed", async () => {
    await waitForComposerDraftsLoaded();
    const threadKey = "env-exit:thread-removed-recover";
    const runId = RunId.make("run-1");
    const runs = Atom.make<ReadonlyArray<{ readonly id: RunId; readonly status: string }> | null>([
      { id: runId, status: "queued" },
    ]);
    beginQueuedRunEdit(threadKey, edit([image("removed")]), runs);
    removeQueuedRunEditAttachment(threadKey, "removed");

    appAtomRegistry.set(runs, [{ id: runId, status: "running" }]);
    await flushComposerDrafts();

    expect(getQueuedRunEdit(threadKey)).toBeNull();
    expect(getComposerDraftSnapshot(threadKey).text).toBe("original");
    expect(getComposerDraftSnapshot(queuedEditDraftKey(threadKey, runId)).text).toBe("");
    expect(appAtomRegistry.get(threadComposerErrorsAtom)[threadKey]?.message).toBe(
      "That message already started. Your edit is back in the composer.",
    );
  });

  it("recovers changed text into an empty thread draft", async () => {
    await waitForComposerDraftsLoaded();
    const threadKey = "env-exit:thread-changed-recover";
    const runId = RunId.make("run-1");
    const runs = Atom.make<ReadonlyArray<{ readonly id: RunId; readonly status: string }> | null>([
      { id: runId, status: "queued" },
    ]);
    beginQueuedRunEdit(threadKey, edit([]), runs);
    setComposerDraftText(queuedEditDraftKey(threadKey, runId), "revised");

    appAtomRegistry.set(runs, [{ id: runId, status: "running" }]);
    await flushComposerDrafts();

    expect(getQueuedRunEdit(threadKey)).toBeNull();
    expect(getComposerDraftSnapshot(threadKey).text).toBe("revised");
    expect(getComposerDraftSnapshot(queuedEditDraftKey(threadKey, runId)).text).toBe("");
    expect(appAtomRegistry.get(threadComposerErrorsAtom)[threadKey]?.message).toBe(
      "That message already started. Your edit is back in the composer.",
    );
  });

  it("preserves a changed edit separately if its run starts with another draft present", () => {
    const threadKey = "env-exit:thread-exit";
    const runId = RunId.make("run-1");
    const runs = Atom.make<ReadonlyArray<{ readonly id: RunId; readonly status: string }> | null>([
      { id: runId, status: "queued" },
    ]);
    setComposerDraftText(threadKey, "other work");
    beginQueuedRunEdit(threadKey, edit([]), runs);
    setComposerDraftText(queuedEditDraftKey(threadKey, runId), "changed");

    appAtomRegistry.set(runs, [{ id: runId, status: "running" }]);

    expect(getQueuedRunEdit(threadKey)).toBeNull();
    expect(getComposerDraftSnapshot(threadKey).text).toBe("other work");
    expect(Object.entries(appAtomRegistry.get(composerDraftsAtom))).toContainEqual([
      expect.stringMatching(/^new-task:recovered-reply-/),
      expect.objectContaining({
        text: "changed",
        project: expect.objectContaining({ environmentId: "env-exit" }),
      }),
    ]);
    expect(appAtomRegistry.get(threadComposerErrorsAtom)[threadKey]?.message).toBe(
      "That message already started. Your edit is saved separately in Unsent.",
    );
  });

  it("reports a cleared edit as discarded when the run starts", () => {
    const threadKey = "env-exit:thread-cleared";
    const runId = RunId.make("run-1");
    const runs = Atom.make<ReadonlyArray<{ readonly id: RunId; readonly status: string }> | null>([
      { id: runId, status: "queued" },
    ]);
    beginQueuedRunEdit(threadKey, edit([]), runs);
    setComposerDraftText(queuedEditDraftKey(threadKey, runId), "");

    appAtomRegistry.set(runs, [{ id: runId, status: "running" }]);

    expect(getQueuedRunEdit(threadKey)).toBeNull();
    expect(getComposerDraftSnapshot(threadKey).text).toBe("");
    expect(appAtomRegistry.get(threadComposerErrorsAtom)[threadKey]?.message).toBe(
      "That message already started, so the edit was discarded.",
    );
  });

  it("treats a removed server attachment as a change when the run starts", () => {
    const threadKey = "env-exit:thread-removed";
    const runId = RunId.make("run-1");
    const runs = Atom.make<ReadonlyArray<{ readonly id: RunId; readonly status: string }> | null>([
      { id: runId, status: "queued" },
    ]);
    setComposerDraftText(threadKey, "other work");
    beginQueuedRunEdit(threadKey, edit([image("kept")]), runs);
    removeQueuedRunEditAttachment(threadKey, "kept");

    appAtomRegistry.set(runs, [{ id: runId, status: "running" }]);

    expect(getQueuedRunEdit(threadKey)).toBeNull();
    expect(appAtomRegistry.get(threadComposerErrorsAtom)[threadKey]?.message).toBe(
      "That message already started. Your edit is saved separately in Unsent.",
    );
  });
});

describe("activeComposerDraftKey", () => {
  const threadKey = "env:thread";
  const editKey = queuedEditDraftKey(threadKey, RunId.make("run-1"));

  it("keeps a queued edit's draft while that edit is open", () => {
    expect(activeComposerDraftKey(threadKey, editKey, edit([]))).toBe(editKey);
  });

  it("falls back to the thread's draft once the edit has ended", () => {
    expect(activeComposerDraftKey(threadKey, editKey, null)).toBe(threadKey);
  });
});

it("blocks model and option picks while a queued edit save is in flight", () => {
  const ref = {
    environmentId: EnvironmentId.make("env-model-save"),
    threadId: ThreadId.make("thread"),
  };
  const threadKey = scopedThreadKey(ref.environmentId, ref.threadId);
  const originalSelection = { instanceId: ProviderInstanceId.make("codex"), model: "original" };
  const edited = { ...edit([]), modelSelection: originalSelection };
  const draftKey = queuedEditDraftKey(threadKey, edited.runId);
  const runs = Atom.make([{ id: edited.runId, status: "queued" }]);
  beginQueuedRunEdit(threadKey, edited, runs);
  const finishSave = startQueuedRunEditSave(threadKey)!;
  const changed = {
    ...originalSelection,
    model: "changed",
    options: [{ id: "effort", value: "high" }],
  };
  selectThreadModel({ ...ref, draftKey }, changed);
  expect(getComposerDraftSnapshot(draftKey).modelSelection).toEqual(originalSelection);
  finishSave(false);
  selectThreadModel({ ...ref, draftKey }, changed);
  expect(getComposerDraftSnapshot(draftKey).modelSelection).toEqual(changed);
});

it.each([false, true])("saves the speed with next-model support %s", async (supported) => {
  const ref = {
    environmentId: EnvironmentId.make(`env-speed-${supported}`),
    threadId: ThreadId.make("thread"),
  };
  const threadKey = scopedThreadKey(ref.environmentId, ref.threadId);
  const modelSelection = {
    instanceId: ProviderInstanceId.make("codex"),
    model: "sol",
    options: [
      { id: "effort", value: "medium" },
      { id: "serviceTier", value: "priority" },
    ],
  };
  modelCommand.inScope = true;
  modelCommand.supportsNextModelSelection = supported;
  modelCommand.run.mockResolvedValue({ _tag: "Success" });
  try {
    selectThreadModel(ref, modelSelection);
    expect(modelCommand.run.mock.calls[0]?.[2]).toEqual({
      environmentId: ref.environmentId,
      input: {
        threadId: ref.threadId,
        modelSelection,
        ...(supported ? { nextMessage: true } : {}),
      },
    });
    await Promise.resolve();
    expect(getComposerDraftSnapshot(threadKey).modelSelection).toBeUndefined();
  } finally {
    modelCommand.run.mockReset();
    modelCommand.inScope = false;
    modelCommand.supportsNextModelSelection = false;
  }
});

it("keeps the newest model or speed feedback when an earlier request fails", async () => {
  const ref = {
    environmentId: EnvironmentId.make("env-model-feedback"),
    threadId: ThreadId.make("thread"),
  };
  const threadKey = scopedThreadKey(ref.environmentId, ref.threadId);
  const original = {
    instanceId: ProviderInstanceId.make("codex"),
    model: "sol",
  };
  const first = Promise.withResolvers<{ readonly _tag: "Failure" }>();
  const second = Promise.withResolvers<{ readonly _tag: "Success" }>();
  modelCommand.inScope = true;
  modelCommand.supportsNextModelSelection = true;
  modelCommand.run.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);

  try {
    selectThreadModel(ref, { ...original, model: "terra" }, "model");
    selectThreadModel(ref, original, "speed");
    first.resolve({ _tag: "Failure" });
    await first.promise;
    expect(appAtomRegistry.get(threadModelChangeAtom)[threadKey]).toMatchObject({
      field: "speed",
      status: "saving",
    });
    expect(getComposerDraftSnapshot(threadKey).modelSelection).toEqual(original);

    second.resolve({ _tag: "Success" });
    await second.promise;
    expect(appAtomRegistry.get(threadModelChangeAtom)[threadKey]).toBeUndefined();
    expect(getComposerDraftSnapshot(threadKey).modelSelection).toBeUndefined();
  } finally {
    modelCommand.run.mockReset();
    modelCommand.inScope = false;
    modelCommand.supportsNextModelSelection = false;
  }
});
