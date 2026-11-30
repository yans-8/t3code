import type { ImagePickerAsset } from "expo-image-picker";

export type GalleryAsset = Pick<
  ImagePickerAsset,
  "uri" | "type" | "fileName" | "mimeType" | "fileSize"
>;

export interface ComposerAttachmentGallery {
  readonly pickAttachmentGallery: (
    limit: number,
    allowsVideos: boolean,
    filesLabel: null,
  ) => Promise<{
    readonly assets: readonly GalleryAsset[];
    readonly failed?: number;
    readonly caption?: string;
  }>;
}

export function getComposerAttachmentGallery(): ComposerAttachmentGallery | null {
  return null;
}
