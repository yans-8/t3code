import { describe, expect, it, vi } from "vite-plus/test";
import { ComposerContextId, EnvironmentId, ThreadId } from "@t3tools/contracts";
import type { FilePreviewItem } from "../components/ui/FilePreviewModal.types";
import type { DraftComposerAttachment } from "./composerImages";
import { composerImageGallery } from "./composerImageGallery";
import { contextImageGallery } from "./contextImageGallery";
import { messageImageGallery, viewedImageGallery } from "../features/threads/messageImageGallery";
import { filePreviewGallery, filePreviewKey, filePreviewName } from "./filePreviewGallery";
import { resolveMarkdownMediaPreview } from "./markdownMedia";

vi.mock("./uuid", () => ({}));

describe("image preview groups", () => {
  it("pages between images a reply cites as links, and leaves other links out", () => {
    const context = {
      environmentId: EnvironmentId.make("test"),
      threadId: ThreadId.make("thread"),
      workspaceRoot: "/repo",
    };
    const group = messageImageGallery(
      {
        text: "[site](https://example.com/) [Before](</repo/East River/model-before.jpg>) · [After](</repo/East River/model-after.jpg>) [notes](/repo/notes.md)",
      },
      context,
    );
    expect(group.map((item) => item.name)).toEqual(["model-before.jpg", "model-after.jpg"]);
    const tapped = resolveMarkdownMediaPreview("/repo/East%20River/model-after.jpg", context);
    expect(tapped?.kind).toBe("image");
    const pages = filePreviewGallery(tapped!.source as FilePreviewItem, group);
    expect(pages).toHaveLength(2);
    expect(pages[1]).toBe(tapped!.source);
  });

  it("keeps viewed tool images in display order and skips an unfinished read", () => {
    const context = {
      environmentId: EnvironmentId.make("test"),
      threadId: ThreadId.make("thread"),
      workspaceRoot: "/repo",
    };
    const group = viewedImageGallery(
      [
        { path: "/repo/snapshot.jpg", pending: false },
        { path: "/repo/loading.jpg", pending: true },
        { path: "/repo/bridgesmall.jpg", pending: false },
        { path: "/repo/earth-small.jpg", pending: false },
      ],
      context,
    );
    const tapped: FilePreviewItem = {
      kind: "image",
      name: "bridgesmall.jpg",
      environmentId: context.environmentId,
      resource: { _tag: "media-file", threadId: context.threadId, path: "/repo/bridgesmall.jpg" },
      sourceIdentifier: "tapped-thumbnail",
    };
    const pages = filePreviewGallery(tapped, group);
    expect(pages.map((item) => item.name)).toEqual([
      "snapshot.jpg",
      "bridgesmall.jpg",
      "earth-small.jpg",
    ]);
    expect(pages[1]).toBe(tapped);
  });

  it.each([false, true])(
    "keeps one entry per image through upload and delivery (file: %s)",
    (fileBacked) => {
      const environmentId = EnvironmentId.make("test");
      const context = { environmentId, threadId: ThreadId.make("thread"), workspaceRoot: null };
      const attachments: DraftComposerAttachment[] = ["a", "b"].map((id) => ({
        id,
        type: "image",
        name: `${id}.png`,
        mimeType: "image/png",
        sizeBytes: 3,
        previewUri: `data:image/png;base64,${id}`,
        ...(fileBacked ? { fileUri: `file:///documents/${id}.png` } : {}),
      }));
      const delivered = (id: string) =>
        messageImageGallery(
          {
            text: "",
            attachments: [
              {
                type: "image",
                id: `uploaded-${id}`,
                name: `${id}.png`,
                mimeType: "image/png",
                sizeBytes: 3,
              },
            ],
          },
          context,
        )[0]!;
      const local = composerImageGallery(attachments, environmentId);
      const uploading = composerImageGallery(
        [{ ...attachments[0]!, uploadedAttachmentId: "uploaded-a" }, attachments[1]!],
        environmentId,
      );
      const uploaded = composerImageGallery(
        attachments.map((attachment) => ({
          ...attachment,
          uploadedAttachmentId: `uploaded-${attachment.id}`,
        })),
        environmentId,
      );
      for (const [selected, gallery] of [
        [local[0]!, local],
        [delivered("a"), uploading],
        [uploading[1]!, uploading],
        [delivered("a"), uploaded],
        [delivered("a"), [...uploaded, delivered("a"), delivered("b")]],
        [delivered("a"), [delivered("a"), delivered("b")]],
      ] as const) {
        const result = filePreviewGallery(selected, gallery);
        expect(result).toHaveLength(2);
        expect(result.map(filePreviewKey)).toEqual([...new Set(gallery.map(filePreviewKey))]);
      }
      expect(composerImageGallery(attachments)).toEqual(local);
    },
  );

  it("gives every remote image page its own media actions", () => {
    const environmentId = EnvironmentId.make("test");
    const ids = ["a", "b"];
    const galleries = [
      messageImageGallery(
        {
          text: "",
          attachments: ids.map((id) => ({
            type: "image" as const,
            id: `uploaded-${id}`,
            name: `${id}.png`,
            mimeType: "image/png",
            sizeBytes: 3,
          })),
        },
        { environmentId, threadId: ThreadId.make("thread"), workspaceRoot: null },
      ),
      composerImageGallery(
        ids.map((id) => ({
          id,
          type: "image",
          name: `${id}.png`,
          mimeType: "image/png",
          sizeBytes: 3,
          previewUri: `data:image/png;base64,${id}`,
          uploadedAttachmentId: `uploaded-${id}`,
        })),
        environmentId,
      ),
      contextImageGallery(
        ids.map((id) => ({
          version: 1,
          kind: "image",
          contextId: ComposerContextId.make(`context-${id}`),
          label: `Screenshot ${id}`,
          attachmentId: `uploaded-${id}`,
          name: `${id}.png`,
          mimeType: "image/png",
          sizeBytes: 3,
        })),
        [],
        environmentId,
      ),
    ];

    for (const gallery of galleries) {
      expect(filePreviewGallery(gallery[0]!, gallery)[1]?.actionsSource).toEqual({
        name: "b.png",
        mimeType: "image/png",
        environmentId,
        resource: {
          _tag: "attachment",
          attachmentId: "uploaded-b",
          fileName: "b.png",
          mimeType: "image/png",
        },
      });
    }
  });

  it("matches remote originals despite metadata and property order differences", () => {
    const environmentId = EnvironmentId.make("test");
    const a: FilePreviewItem = {
      kind: "image",
      environmentId,
      resource: { _tag: "attachment", attachmentId: "a", fileName: "old.png" },
    };
    const b: FilePreviewItem = {
      kind: "image",
      environmentId,
      resource: {
        attachmentId: "a",
        _tag: "attachment",
        fileName: "new.png",
        mimeType: "image/png",
      },
    };
    expect(filePreviewKey(a)).toBe(filePreviewKey(b));
    expect(filePreviewGallery(b, [a])).toEqual([b]);
  });
});

describe("filePreviewName", () => {
  it.each([
    ["https://drop.example.com/My%20Screenshot.png", "My Screenshot.png"],
    ["https://drop.example.com/caf%C3%A9.png?size=2", "café.png"],
    ["https://drop.example.com/100%.png", "100%.png"],
  ])("titles %s with its decoded file name", (uri, name) => {
    expect(filePreviewName({ kind: "image", uri })).toBe(name);
  });
});
