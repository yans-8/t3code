/**
 * CommonMark ends a link or image destination at the first space, so `![shot](/Users/me/My
 * Shots/a.png)` stays text. Agents write local paths that way, so an absolute local path with
 * spaces, closed right after by `)`, is wrapped as `<…>`, the destination form that allows
 * spaces. URLs, relative paths, titles and paths with brackets or parentheses are left alone.
 */
const SPACED_LOCAL_DESTINATION =
  /\]\(((?:\/|~\/|[A-Za-z]:[\\/])[^\s<>()"]*(?:[^\S\n]+[^\s<>()"'][^\s<>()"]*)+)\)/g;

export interface SpacedPathSource {
  /** The Markdown with each spaced local path destination wrapped in `<…>`. */
  readonly source: string;
  /** Maps an offset in `source` back to the same place in the original text. */
  readonly toOriginal: (offset: number) => number;
}

/** Whether `offset` sits inside a backtick code span that opened earlier on its line. */
function inInlineCode(text: string, offset: number): boolean {
  const line = text.slice(text.lastIndexOf("\n", offset - 1) + 1, offset);
  let open = 0;
  for (const run of line.matchAll(/`+/g)) {
    if (open === 0) open = run[0].length;
    else if (run[0].length === open) open = 0;
  }
  return open !== 0;
}

/** True when `text` may hold a destination `wrapSpacedLocalPathDestinations` would wrap. */
export function hasSpacedLocalPathDestination(text: string): boolean {
  return new RegExp(SPACED_LOCAL_DESTINATION.source).test(text);
}

/**
 * Wraps spaced local path destinations outside code, or returns null when there are none.
 * `inCode` reports whether an offset in `text` sits in a code block; spans on the line are
 * checked here.
 */
export function wrapSpacedLocalPathDestinations(
  text: string,
  inCode: (offset: number) => boolean = () => false,
): SpacedPathSource | null {
  // Source offsets where a `<` or `>` was inserted, in order.
  const inserted: number[] = [];
  let source = "";
  let copied = 0;
  for (const match of text.matchAll(new RegExp(SPACED_LOCAL_DESTINATION))) {
    const start = match.index + 2;
    const end = start + match[1]!.length;
    if (inCode(match.index) || inInlineCode(text, match.index)) continue;
    source += text.slice(copied, start);
    inserted.push(source.length);
    source += `<${text.slice(start, end)}`;
    inserted.push(source.length);
    source += ">";
    copied = end;
  }
  if (inserted.length === 0) return null;
  source += text.slice(copied);
  return {
    source,
    toOriginal: (offset) => {
      let before = 0;
      while (before < inserted.length && inserted[before]! < offset) before++;
      return offset - before;
    },
  };
}
