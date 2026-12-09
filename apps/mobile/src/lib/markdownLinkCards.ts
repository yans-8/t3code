import type { Link, Root, RootContent } from "mdast";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";
import {
  describeLinkCard,
  selectLinkCards,
  type LinkCardCandidate,
  type LinkCardDescription,
} from "@t3tools/client-runtime/personal/link-cards";

const parser = unified().use(remarkParse).use(remarkGfm);
const HAS_WEB_LINK = /https?:\/\//iu;

export type MarkdownLinkCardPart =
  | { readonly kind: "markdown"; readonly offset: number; readonly markdown: string }
  | {
      readonly kind: "cards";
      readonly offset: number;
      readonly cards: ReadonlyArray<LinkCardDescription>;
    };

function plainText(node: RootContent): string {
  if ("value" in node && typeof node.value === "string") return node.value;
  return "children" in node
    ? (node.children as RootContent[]).map((child) => plainText(child)).join("")
    : "";
}

function linksIn(node: RootContent): Link[] {
  if (node.type === "link") return [node];
  return "children" in node
    ? (node.children as RootContent[]).flatMap((child) => linksIn(child))
    : [];
}

const candidate = (link: Link): LinkCardCandidate => ({ url: link.url, label: plainText(link) });

function parse(markdown: string): Root | null {
  return HAS_WEB_LINK.test(markdown) ? parser.parse(markdown) : null;
}

/** The URLs that get cards in one reply: its first few distinct web links. */
export function linkCardUrls(markdown: string): ReadonlySet<string> {
  const root = parse(markdown);
  if (!root) return new Set();
  return new Set(selectLinkCards(root.children.flatMap(linksIn).map(candidate)).map((c) => c.url));
}

/** A paragraph that is one link and nothing else, apart from punctuation around it. */
function isLinkOnly(node: RootContent, link: Link): boolean {
  return (
    node.type === "paragraph" &&
    node.children.every(
      (child) =>
        child === link || (child.type === "text" && /^[\s.,:;!?()–—-]*$/u.test(child.value)),
    )
  );
}

/**
 * Cuts a markdown segment after each top-level block (paragraph, list, table, quote) whose links
 * get cards, so the cards sit under that block. A paragraph that is only its link gives its
 * place to the card. `allowed` comes from `linkCardUrls` over the whole reply.
 */
export function splitMarkdownLinkCards(
  markdown: string,
  allowed: ReadonlySet<string>,
): MarkdownLinkCardPart[] {
  const whole: MarkdownLinkCardPart[] = [{ kind: "markdown", offset: 0, markdown }];
  if (allowed.size === 0) return whole;
  const root = parse(markdown);
  if (!root) return whole;
  const parts: MarkdownLinkCardPart[] = [];
  const seen = new Set<string>();
  let cut = 0;
  const pushMarkdown = (end: number) => {
    const text = markdown.slice(cut, end);
    if (text.trim().length > 0) parts.push({ kind: "markdown", offset: cut, markdown: text });
  };
  for (const node of root.children) {
    const start = node.position?.start.offset;
    const end = node.position?.end.offset;
    if (start === undefined || end === undefined || node.type === "definition") continue;
    const cards: Array<{ link: Link; card: LinkCardDescription }> = [];
    for (const link of linksIn(node)) {
      const { url, label } = candidate(link);
      const card = describeLinkCard(url, label);
      if (!card || !allowed.has(card.url) || seen.has(card.url)) continue;
      seen.add(card.url);
      cards.push({ link, card });
    }
    if (cards.length === 0) continue;
    const replaced = cards.length === 1 && isLinkOnly(node, cards[0]!.link);
    pushMarkdown(replaced ? start : end);
    parts.push({ kind: "cards", offset: replaced ? start : end, cards: cards.map((c) => c.card) });
    cut = end;
  }
  if (parts.length === 0) return whole;
  pushMarkdown(markdown.length);
  return parts;
}
