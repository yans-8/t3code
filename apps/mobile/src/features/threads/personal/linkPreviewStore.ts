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
import type { EnvironmentId } from "@t3tools/contracts";
import type { AtomRegistry } from "effect/reactivity";

import { m } from "../../../i18n/messages";
import { serverEnvironment } from "../../../state/server";
import { readDraftLinkPreviews, updateDraftLinkPreviews } from "./linkPreviewDrafts";

/**
 * Link cards in the composer: a pasted Superhuman, Slack or LinkedIn link is read once through
 * the host's link preview command (the desktop app's `linkPreview.fetch`), and a ready preview
 * goes to the agent as a `<link-preview>` block after the message.
 */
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
    ).then((result) =>
      updateDraftLinkPreviews(input.draftKey, (current) =>
        current.map((candidate): LinkPreviewEntry => {
          if (candidate.token !== entry.token) return candidate;
          if (result._tag === "Success") {
            return { ...candidate, status: "ready", preview: result.value };
          }
          return {
            ...candidate,
            status: "unavailable",
            reason: isAtomCommandInterrupted(result)
              ? null
              : thrownErrorMessage(squashAtomCommandFailure(result), m),
          };
        }),
      ),
    );
  }
}
