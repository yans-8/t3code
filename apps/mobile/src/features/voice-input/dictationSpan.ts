/** Where the dictated words sit in the committed draft, or null when they can't be found once. */
export function locateDictation(
  text: string,
  speech: string,
  caret: number,
): { readonly start: number; readonly end: number } | null {
  const words = speech.trim();
  if (!words) return null;
  const nearCaret = text.lastIndexOf(words, Math.max(0, caret - words.length));
  const start =
    nearCaret !== -1 && nearCaret + words.length <= caret
      ? nearCaret
      : text.indexOf(words) === text.lastIndexOf(words)
        ? text.indexOf(words)
        : -1;
  return start === -1 ? null : { start, end: start + words.length };
}
