import { markdownTaskMarkerOffset } from "@t3tools/shared/markdownTaskList";

export function nativeTaskMarkerOffset(
  markdown: string,
  event: { readonly index: number; readonly text: string; readonly checked: boolean },
  sourceOffset: number,
  prefixLength: number,
): number | null {
  const bom = markdown.startsWith("\uFEFF") ? 1 : 0;
  const marker = markdownTaskMarkerOffset(
    markdown.slice(bom),
    event.index,
    event.text,
    event.checked,
  );
  const relative = marker === null ? null : marker + bom - prefixLength;
  return relative !== null && relative >= 0 ? sourceOffset + relative : null;
}
