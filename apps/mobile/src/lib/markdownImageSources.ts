import { parseMarkdownDocument, type MarkdownNode } from "./markdownDocument";

export function markdownImageSources(markdown: string): string[] {
  if (!markdown.includes("![") && !/<img[\s>]/i.test(markdown)) return [];
  return [...new Set(markdownMediaHrefs(markdown).flatMap((ref) => (ref.embed ? [ref.href] : [])))];
}

/** Embedded images and linked targets in reading order; a link may cite an image file. */
export function markdownMediaHrefs(markdown: string): { href: string; embed: boolean }[] {
  const refs: { href: string; embed: boolean }[] = [];
  const visit = (node: MarkdownNode) => {
    if (node.type === "image") refs.push({ href: node.url, embed: true });
    if (node.type === "link") refs.push({ href: node.url, embed: false });
    if ("children" in node) node.children.forEach(visit);
  };
  visit(parseMarkdownDocument(markdown));
  return refs;
}
