/**
 * Link cards under an assistant reply's paragraph: which service a link belongs to and a
 * readable title for it, worked out from the URL alone (no fetches). The app turns the
 * service into its translated subtitle and icon.
 */
import type { PullRequestSummary } from "@t3tools/contracts";
import type { Link, RootContent } from "mdast";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";

export type LinkCardService =
  | "google-slides"
  | "google-docs"
  | "google-sheets"
  | "google-drive"
  | "artifact"
  | "github-pull"
  | "github-issue"
  | "github"
  | "vercel"
  | "notion"
  | "figma"
  | "loom"
  | "youtube"
  | "web";

export interface LinkCardDescription {
  readonly url: string;
  readonly service: LinkCardService;
  /** The hostname without `www.`, shown as the subtitle for plain web links. */
  readonly host: string;
  /** The link text, or a name read from the URL; null when neither says anything. */
  readonly title: string | null;
  /** `owner/repo` for GitHub links. */
  readonly repo?: string;
  /** The pull request or issue number for GitHub links. */
  readonly number?: number;
}

/** Cards shown under one reply; further links stay inline only. */
export const LINK_CARDS_PER_MESSAGE = 3;

/** Brand background hex per link-card service; plain web links use a neutral surface (`null`). */
export const LINK_CARD_BRAND_COLORS: Readonly<Record<LinkCardService, string | null>> = {
  "google-slides": "#F4B400",
  "google-docs": "#4285F4",
  "google-sheets": "#0F9D58",
  "google-drive": "#1FA463",
  artifact: "#D97757",
  "github-pull": "#1F883D",
  "github-issue": "#1F883D",
  github: "#24292F",
  vercel: "#000000",
  notion: "#37352F",
  figma: "#A259FF",
  loom: "#625DF5",
  youtube: "#FF0000",
  web: null,
};

export type PullRequestFactState = "merged" | "closed" | "draft" | "open";
export type PullRequestFactChecks = "passing" | "failing" | "running";
export type PullRequestFactReview = "approved" | "changes-requested";

export interface PullRequestFacts {
  readonly state: PullRequestFactState;
  readonly checks: PullRequestFactChecks | null;
  readonly review: PullRequestFactReview | null;
  readonly hasDiffStats: boolean;
  readonly additions: number;
  readonly deletions: number;
}

/**
 * Classifies a stored pull request summary into display facts (state, checks, review, diff size)
 * without making any host request.
 */
export function resolvePullRequestFacts(
  summary: Pick<
    PullRequestSummary,
    "state" | "isDraft" | "checksState" | "reviewDecision" | "additions" | "deletions"
  >,
): PullRequestFacts {
  const state: PullRequestFactState =
    summary.state === "merged"
      ? "merged"
      : summary.state === "closed"
        ? "closed"
        : summary.isDraft
          ? "draft"
          : "open";
  const checks: PullRequestFactChecks | null =
    summary.state !== "open" || !summary.checksState
      ? null
      : summary.checksState === "passing"
        ? "passing"
        : summary.checksState === "failing"
          ? "failing"
          : "running";
  const review: PullRequestFactReview | null =
    summary.state !== "open"
      ? null
      : summary.reviewDecision === "approved"
        ? "approved"
        : summary.reviewDecision === "changes-requested"
          ? "changes-requested"
          : null;
  const hasDiffStats = summary.additions !== undefined || summary.deletions !== undefined;
  return {
    state,
    checks,
    review,
    hasDiffStats,
    additions: summary.additions ?? 0,
    deletions: summary.deletions ?? 0,
  };
}

const hostIs = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`);

/** Notion and Loom end a slug with a 32-character hex id. */
const TRAILING_ID = /(?:^|-)[0-9a-f]{32}$/iu;

function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/** A path segment as words, or null when it reads as an id rather than a name. */
function nameFromSegment(segment: string | undefined): string | null {
  if (!segment) return null;
  const words = decodeSegment(segment)
    .replace(TRAILING_ID, "")
    .replace(/\.(?:html?|php|aspx?)$/iu, "")
    .replace(/[-_+]+/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
  if (words.length === 0 || words.length > 80 || !/\p{L}/u.test(words)) return null;
  // A long run of letters and digits with no spaces is an id, not a name.
  if (!words.includes(" ") && words.length > 20 && /\d/u.test(words)) return null;
  return words;
}

function cleanLabel(label: string | undefined, url: URL): string | null {
  const text = label?.replace(/\s+/gu, " ").trim();
  if (!text) return null;
  const bare = (value: string) => value.replace(/^https?:\/\//iu, "").replace(/\/$/u, "");
  if (bare(text) === bare(url.href) || bare(text) === bare(`${url.host}${url.pathname}`))
    return null;
  return text;
}

/**
 * What a card for this link shows. Null for links that are not web pages (mail, phone, files)
 * or carry credentials.
 */
export function describeLinkCard(href: string, label?: string): LinkCardDescription | null {
  let url: URL;
  try {
    url = new URL(href.trim());
  } catch {
    return null;
  }
  if ((url.protocol !== "https:" && url.protocol !== "http:") || url.username || url.password)
    return null;
  const host = url.hostname.toLowerCase().replace(/^www\./u, "");
  const segments = url.pathname.split("/").filter(Boolean);
  const linkText = cleanLabel(label, url);
  const base = { url: url.href, host };
  const described = (
    service: LinkCardService,
    title: string | null,
    extra?: Pick<LinkCardDescription, "repo" | "number">,
  ): LinkCardDescription => ({ ...base, service, title: linkText ?? title, ...extra });

  if (host === "docs.google.com") {
    const kind = segments[0] === "u" ? segments[2] : segments[0];
    if (kind === "presentation") return described("google-slides", null);
    if (kind === "document") return described("google-docs", null);
    if (kind === "spreadsheets") return described("google-sheets", null);
    return described("google-drive", null);
  }
  if (host === "drive.google.com") return described("google-drive", null);
  if (host === "claude.ai") {
    const artifact = segments[0] === "code" ? segments[1] : segments[0];
    if (artifact === "artifact") return described("artifact", null);
  }
  if (host === "github.com" && segments.length >= 2) {
    const [owner, name, kind, id] = segments;
    const repo = `${owner}/${name}`;
    const number = id && /^\d+$/u.test(id) ? Number(id) : undefined;
    if (kind === "pull" && number !== undefined)
      return described("github-pull", `${repo}#${number}`, { repo, number });
    if (kind === "issues" && number !== undefined)
      return described("github-issue", `${repo}#${number}`, { repo, number });
    return described("github", repo, { repo });
  }
  if (hostIs(host, "vercel.app")) {
    const project = host.slice(0, -".vercel.app".length);
    return described("vercel", nameFromSegment(segments.at(-1)) ?? nameFromSegment(project));
  }
  if (hostIs(host, "notion.so") || hostIs(host, "notion.site"))
    return described("notion", nameFromSegment(segments.at(-1)));
  if (hostIs(host, "figma.com")) {
    const at = segments.findIndex((segment) =>
      ["file", "design", "proto", "board", "slides"].includes(segment),
    );
    return described("figma", at >= 0 ? nameFromSegment(segments[at + 2]) : null);
  }
  if (hostIs(host, "loom.com"))
    return described("loom", segments[0] === "share" ? nameFromSegment(segments[1]) : null);
  if (hostIs(host, "youtube.com") || host === "youtu.be") return described("youtube", null);
  return described("web", nameFromSegment(segments.at(-1)));
}

export interface LinkCardCandidate {
  readonly url: string;
  readonly label?: string;
}

/**
 * The links of one reply that get cards: web links in order, each URL once, at most
 * `LINK_CARDS_PER_MESSAGE`. Numbered source markers such as `[1]` stay inline.
 */
export function selectLinkCards(
  candidates: Iterable<LinkCardCandidate>,
  limit = LINK_CARDS_PER_MESSAGE,
): LinkCardDescription[] {
  const cards: LinkCardDescription[] = [];
  const seen = new Set<string>();
  for (const candidate of candidates) {
    if (cards.length >= limit) break;
    if (candidate.label !== undefined && /^\s*\[?\d{1,3}\]?\s*$/u.test(candidate.label)) continue;
    const card = describeLinkCard(candidate.url, candidate.label);
    if (!card || seen.has(card.url)) continue;
    seen.add(card.url);
    cards.push(card);
  }
  return cards;
}

const linkParser = unified().use(remarkParse).use(remarkGfm);

function plainText(node: RootContent): string {
  if ("value" in node && typeof node.value === "string") return node.value;
  return "children" in node
    ? (node.children as RootContent[]).map((child) => plainText(child)).join("")
    : "";
}

/** Text around a standalone link may only be punctuation or spacing. */
const FILLER = /^[\s.,:;!?()–—-]*$/u;

/**
 * The link a paragraph consists of, when it is one link and nothing else (bold or italic around
 * it is fine). A link inside a sentence, list line or table cell already has its context beside
 * it, so it stays inline and gets no card.
 */
function standaloneLink(nodes: ReadonlyArray<RootContent>): Link | null {
  let found: Link | null = null;
  for (const node of nodes) {
    if (node.type === "text" && FILLER.test(node.value)) continue;
    if (node.type === "break") continue;
    const link =
      node.type === "link"
        ? node
        : node.type === "strong" || node.type === "emphasis"
          ? standaloneLink(node.children as RootContent[])
          : null;
    if (!link || found) return null;
    found = link;
  }
  return found;
}

/** Links in this block that stand on their own line; only these get cards. */
export function standaloneLinksIn(node: RootContent): Link[] {
  if (node.type === "paragraph") {
    const link = standaloneLink(node.children as RootContent[]);
    return link ? [link] : [];
  }
  if (node.type === "code" || node.type === "table" || node.type === "heading") return [];
  return "children" in node
    ? (node.children as RootContent[]).flatMap((child) => standaloneLinksIn(child))
    : [];
}

/**
 * The cards one reply gets, from its markdown: links that stand on their own line (written or
 * bare), chosen by `selectLinkCards`. Links inside sentences, lists with other text and tables
 * stay inline only, so a card never repeats a link the reader already sees next to its context.
 */
export function replyLinkCards(
  markdown: string,
  limit = LINK_CARDS_PER_MESSAGE,
): LinkCardDescription[] {
  if (!/https?:\/\//iu.test(markdown)) return [];
  const root = linkParser.parse(markdown);
  return selectLinkCards(
    root.children
      .flatMap(standaloneLinksIn)
      .map((link) => ({ url: link.url, label: plainText(link) })),
    limit,
  );
}
