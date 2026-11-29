import { requireOptionalNativeModule } from "expo";
import type { ComposerAttachmentGallery } from "./composerAttachmentGallery";

const gallery = requireOptionalNativeModule<ComposerAttachmentGallery>("T3NativeControls");

export function getComposerAttachmentGallery(): ComposerAttachmentGallery | null {
  return typeof gallery?.pickAttachmentGallery === "function" ? gallery : null;
}
