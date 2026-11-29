import {
  isEmailFenceLanguage,
  parseEmailBlock,
  type EmailDraft,
} from "@t3tools/client-runtime/personal/email-cards";
import type { Element as HastElement, Root as HastRoot, RootContent } from "hast";

import { markdownTree } from "../../markdown/wordsHast";
import { hastPlainTextDeep } from "./markdownHast.logic";

export * from "@t3tools/client-runtime/personal/email-cards";

function isEmailFence(node: HastElement): boolean {
  const className = node.properties.className;
  const classes = Array.isArray(className) ? className.map(String) : [String(className ?? "")];
  return classes.some((name) => {
    const lower = name.toLowerCase();
    return lower.startsWith("language-") && isEmailFenceLanguage(lower.slice("language-".length));
  });
}

function collectEmailFences(nodes: ReadonlyArray<RootContent>, out: string[]) {
  for (const node of nodes) {
    if (node.type !== "element") continue;
    const code = node.tagName === "pre" ? node.children[0] : undefined;
    if (code?.type === "element" && code.tagName === "code") {
      if (isEmailFence(code)) out.push(hastPlainTextDeep(code));
      continue;
    }
    collectEmailFences(node.children, out);
  }
}

let lastScan: { markdown: string; drafts: ReadonlyArray<EmailDraft> } | null = null;

/** Every email fence in a message, in order, read from the same Markdown tree the chat renders. */
export function findEmailDrafts(markdown: string): ReadonlyArray<EmailDraft> {
  if (lastScan?.markdown === markdown) return lastScan.drafts;
  const sources: string[] = [];
  const tree: HastRoot = markdownTree(markdown);
  collectEmailFences(tree.children, sources);
  const drafts = sources.flatMap((source) => parseEmailBlock(source) ?? []);
  lastScan = { markdown, drafts };
  return drafts;
}
