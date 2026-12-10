import { replyImagePaths } from "@t3tools/client-runtime/personal/reply-cards";
import {
  resolveViewedImageAsset,
  viewedImageMarkdownSource,
  type ViewedImage,
} from "@t3tools/client-runtime/work-log/presentation";
import type { ChatAttachment, EnvironmentId, ThreadId } from "@t3tools/contracts";
import { imageMimeType } from "@t3tools/shared/image";
import type { FilePreviewItem } from "../../components/ui/FilePreviewModal.types";
import { remoteAttachmentImageSource } from "../../lib/filePreviewGallery";
import { markdownMediaHrefs } from "../../lib/markdownImageSources";
import { resolveMarkdownMediaPreview } from "../../lib/markdownMedia";

function normalizeMediaHref(value: string): string {
  const withoutScheme = value.replace(/^file:\/\//iu, "");
  try {
    return decodeURIComponent(withoutScheme);
  } catch {
    return withoutScheme;
  }
}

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
  const hrefs = markdownMediaHrefs(message.text);
  for (const { href, embed } of hrefs) {
    const preview = resolveMarkdownMediaPreview(href, { ...context, imageEmbed: embed });
    if (preview?.kind === "image") images.push(preview.source);
  }
  // Screenshots named by path get a thumbnail strip; they page with the reply's other images.
  const linked = new Set(hrefs.map(({ href }) => normalizeMediaHref(href)));
  for (const path of replyImagePaths(message.text)) {
    if (linked.has(normalizeMediaHref(path))) continue;
    const preview = resolveMarkdownMediaPreview(viewedImageMarkdownSource(path), {
      ...context,
      imageEmbed: true,
    });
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
