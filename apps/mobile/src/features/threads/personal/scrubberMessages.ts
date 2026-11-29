import { replaceComposerContextReferences } from "@t3tools/shared/composerContextReferences";

export interface ScrubberMessage {
  readonly id: string;
  /** The row's index in the feed list. */
  readonly rowIndex: number;
  readonly text: string;
  readonly starred: boolean;
}

function cleanScrubberPreviewText(raw: string): string {
  const withoutPreviews = raw
    .replace(/<link-preview\b[^>]*>[\s\S]*?<\/link-preview>/giu, " ")
    .replace(/<link-preview\b[\s\S]*$/iu, " ");
  const withoutContext = replaceComposerContextReferences(
    withoutPreviews,
    (reference) => reference.label,
  ).replace(/t3-context:\/\/\S+/giu, " ");
  return withoutContext.replace(/\s+/g, " ").trim().slice(0, 160);
}

/** The user's messages in the feed list, in order, with their row indexes. */
export function scrubberMessagesOf(
  rows: ReadonlyArray<{ readonly type: string; readonly id: string }>,
  starred: ReadonlySet<string>,
): ReadonlyArray<ScrubberMessage> {
  const messages: ScrubberMessage[] = [];
  rows.forEach((row, rowIndex) => {
    if (row.type !== "message" || !("message" in row)) return;
    const message = row.message as {
      readonly role: string;
      readonly text: string;
      readonly id: string;
    };
    if (message.role !== "user") return;
    messages.push({
      id: row.id,
      rowIndex,
      text: cleanScrubberPreviewText(message.text),
      starred: starred.has(message.id),
    });
  });
  return messages;
}
