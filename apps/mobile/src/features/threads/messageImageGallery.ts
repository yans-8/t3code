import {
  resolveViewedImageAsset,
  type ViewedImage,
} from "@t3tools/client-runtime/work-log/presentation";
import type { ChatAttachment, EnvironmentId, ThreadId } from "@t3tools/contracts";
import { imageMimeType } from "@t3tools/shared/image";
import type { FilePreviewItem } from "../../components/ui/FilePreviewModal.types";
import { remoteAttachmentImageSource } from "../../lib/filePreviewGallery";
import { markdownMediaHrefs } from "../../lib/markdownImageSources";
import { resolveMarkdownMediaPreview } from "../../lib/markdownMedia";

export function messageImageGallery(
  message: { readonly text: string; readonly attachments?: readonly ChatAttachment[] },
  context: {
    environmentId: EnvironmentId;
    threadId: ThreadId;
    workspaceRoot: string | null | undefined;
  },
): FilePreviewItem[] {
  const images: FilePreviewItem[] = [];
  for (const attachment of message.attachments ?? []) {
    if (attachment.type !== "image" && imageMimeType(attachment) === null) continue;
    images.push(remoteAttachmentImageSource(context.environmentId, attachment.id, attachment));
  }
  for (const { href, embed } of markdownMediaHrefs(message.text)) {
    const preview = resolveMarkdownMediaPreview(href, { ...context, imageEmbed: embed });
    if (preview?.kind === "image") images.push(preview.source);
  }
  return images;
}

export function viewedImageGallery(
  images: readonly ViewedImage[],
  context: Parameters<typeof messageImageGallery>[1],
): FilePreviewItem[] {
  return images.flatMap(({ path, pending }) => {
    if (pending) return [];
    const image = resolveViewedImageAsset(path, context);
    if (image === null) return [];
    return [
      {
        kind: "image",
        name: image.alt,
        environmentId: context.environmentId,
        resource: image.resource,
        srcFragment: image.srcFragment,
      },
    ];
  });
}
