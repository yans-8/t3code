import {
  linkPreviewEntriesAfterPaste,
  previewableLinksInText,
  type LinkPreviewEntry,
} from "@t3tools/client-runtime/personal/link-preview";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  PUBLIC_LINK_CARD_THUMBNAIL_MAX_CHARS,
  type EnvironmentId,
  type LinkPreview,
} from "@t3tools/contracts";
import type { AtomRegistry } from "effect/reactivity";

import { m } from "../../../i18n/messages";
import { serverEnvironment } from "../../../state/server";
import { readDraftLinkPreviews, updateDraftLinkPreviews } from "./linkPreviewDrafts";

async function compactPublicThumbnail(preview: LinkPreview): Promise<LinkPreview> {
  const { thumbnail, ...metadata } = preview;
  if (
    preview.source !== "web" ||
    thumbnail === undefined ||
    thumbnail.length <= PUBLIC_LINK_CARD_THUMBNAIL_MAX_CHARS
  )
    return preview;

  try {
    const [{ File }, { ImageManipulator, SaveFormat }] = await Promise.all([
      import("expo-file-system"),
      import("expo-image-manipulator"),
    ]);
    const manipulation = ImageManipulator.manipulate(thumbnail, { maxWidth: 112, maxHeight: 112 });
    try {
      const image = await manipulation.renderAsync();
      try {
        const { base64, uri } = await image.saveAsync({
          format: SaveFormat.JPEG,
          compress: 0.75,
          base64: true,
        });
        const file = new File(uri);
        if (file.exists) file.delete();
        const compact = base64 && `data:image/jpeg;base64,${base64}`;
        return compact && compact.length <= PUBLIC_LINK_CARD_THUMBNAIL_MAX_CHARS
          ? { ...metadata, thumbnail: compact }
          : metadata;
      } finally {
        image.release();
      }
    } finally {
      manipulation.release();
    }
  } catch {
    return metadata;
  }
}

/** Fetch once through the host, and prepare the card before exposing it to the composer. */
export function requestLinkPreviews(input: {
  readonly registry: AtomRegistry.AtomRegistry;
  readonly draftKey: string;
  readonly environmentId: EnvironmentId;
  readonly pastedText: string;
  /** The draft before the paste. */
  readonly prompt: string;
}): void {
  if (previewableLinksInText(input.pastedText).length === 0) return;
  const { entries, fresh } = linkPreviewEntriesAfterPaste({
    entries: readDraftLinkPreviews(input.draftKey),
    pastedText: input.pastedText,
    prompt: input.prompt,
  });
  updateDraftLinkPreviews(input.draftKey, () => entries);
  for (const entry of fresh) {
    void runAtomCommand(
      input.registry,
      serverEnvironment.fetchLinkPreview,
      { environmentId: input.environmentId, input: { url: entry.url } },
      { label: "fetch link preview", reportFailure: false, reportDefect: false },
    ).then(async (result) => {
      const preview = result._tag === "Success" ? await compactPublicThumbnail(result.value) : null;
      const reason =
        result._tag === "Success" || isAtomCommandInterrupted(result)
          ? null
          : thrownErrorMessage(squashAtomCommandFailure(result), m);
      updateDraftLinkPreviews(input.draftKey, (current) =>
        current.map((candidate): LinkPreviewEntry => {
          if (candidate.token !== entry.token) return candidate;
          return preview === null
            ? { ...candidate, status: "unavailable", reason }
            : { ...candidate, status: "ready", preview };
        }),
      );
    });
  }
}
