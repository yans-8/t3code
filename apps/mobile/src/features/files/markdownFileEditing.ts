export function formatMarkdownSelection(
  contents: string,
  selection: { readonly start: number; readonly end: number },
  prefix: string,
  suffix?: string,
) {
  const start = Math.max(0, Math.min(selection.start, contents.length));
  const end = Math.max(start, Math.min(selection.end, contents.length));
  if (suffix !== undefined) {
    return {
      contents:
        contents.slice(0, start) +
        prefix +
        contents.slice(start, end) +
        suffix +
        contents.slice(end),
      cursor: end + prefix.length,
    };
  }
  const lineStart = start === 0 ? 0 : contents.lastIndexOf("\n", start - 1) + 1;
  const selected = contents.slice(lineStart, end);
  const replacement = prefix + selected.replace(/\n(?=.)/g, "\n" + prefix);
  return {
    contents: contents.slice(0, lineStart) + replacement + contents.slice(end),
    cursor: lineStart + replacement.length,
  };
}
