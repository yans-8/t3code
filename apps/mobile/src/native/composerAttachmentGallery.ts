import type { ImagePickerAsset } from "expo-image-picker";

export type GalleryAsset = Pick<
  ImagePickerAsset,
  "uri" | "type" | "fileName" | "mimeType" | "fileSize"
>;

export interface ComposerAttachmentGallery {
  readonly pickAttachmentGallery: (
    limit: number,
    allowsVideos: boolean,
    filesLabel: string | null,
  ) => Promise<{
    readonly assets: readonly GalleryAsset[];
    readonly chooseFiles?: boolean;
    readonly failed?: number;
  }>;
}

export function getComposerAttachmentGallery(): ComposerAttachmentGallery | null {
  return null;
}
