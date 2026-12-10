import { resolveThreadTitlePresentation } from "@t3tools/shared/threadTitleIcon";

/**
 * A tab chip's short label: the title's leading emoji, if any, and its first words. Chips never
 * cut a title in the middle; a word too long for the chip truncates at its tail.
 */
export function threadTabLabel(title: string, maxWords: number): string {
  const { displayTitle, mark } = resolveThreadTitlePresentation(title.trim());
  const words = displayTitle.split(/\s+/).filter((word) => word.length > 0);
  const text = words.slice(0, Math.max(1, maxWords)).join(" ");
  return mark.kind === "emoji" ? `${mark.emoji} ${text}` : text;
}

/** About one word on a folded Duo or phone, more where the strip has room. */
export function threadTabWordCount(stripWidth: number): number {
  if (stripWidth >= 720) return 3;
  if (stripWidth >= 480) return 2;
  return 1;
}
