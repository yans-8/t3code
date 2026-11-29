/** Reply to a part: a selection, a whole message or one table row as a Markdown quote. */

/** Selected text as a Markdown quote followed by a blank line, or null when nothing is selected. */
export function formatSelectionQuote(text: string): string | null {
  const lines = text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.trimEnd());
  while (lines.length > 0 && lines[0] === "") lines.shift();
  while (lines.length > 0 && lines.at(-1) === "") lines.pop();
  if (lines.length === 0) return null;
  return `${lines.map((line) => (line === "" ? ">" : `> ${line}`)).join("\n")}\n\n`;
}

/** One table row as `> Header: value · Header: value`, skipping empty cells. */
export function formatTableRowQuote(
  headers: ReadonlyArray<string>,
  cells: ReadonlyArray<string>,
): string | null {
  const clean = (value: string | undefined) => (value ?? "").replace(/\s+/g, " ").trim();
  const parts = cells.flatMap((cell, index) => {
    const value = clean(cell);
    if (value === "") return [];
    const header = clean(headers[index]);
    return [header === "" ? value : `${header}: ${value}`];
  });
  return parts.length === 0 ? null : `> ${parts.join(" · ")}\n\n`;
}
