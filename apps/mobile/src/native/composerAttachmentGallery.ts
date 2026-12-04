import type { ImagePickerAsset } from "expo-image-picker";

export type GalleryAsset = Pick<
  ImagePickerAsset,
  "uri" | "type" | "fileName" | "mimeType" | "fileSize"
>;

export interface ComposerAttachmentGallery {
  readonly pickAttachmentGallery: (
    limit: number,
    allowsVideos: boolean,
    sendLabel: string | null,
    vocabulary?: readonly string[],
  ) => Promise<{
    readonly assets: readonly GalleryAsset[];
    readonly failed?: number;
    readonly caption?: string;
    readonly send?: boolean;
  }>;
}

export function getComposerAttachmentGallery(): ComposerAttachmentGallery | null {
  return null;
}
