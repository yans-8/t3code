import type { ThreadTitleRegenerationStatus } from "@t3tools/contracts";

const leadingEmoji =
  /^((?:\p{Regional_Indicator}{2}|[#*0-9]\uFE0F?\u20E3|\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})*(?:\u200D\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})*)*))\s+/u;

// Keep the Mac sidebar strokes and subject order for titles both apps recognize.
const symbols = {
  plate: "m3 8 9-4 9 4-9 4-9-4Zm0 4 9 4 9-4M3 16l9 4 9-4",
  deals: "M6 7V4h12v3M4 9h16v11H4zM8 14l2 2 4-4M15 16h2",
  gift: "M4 10h16v4H4zM6 14v6h12v-6M12 10v10m0-10C6 11 5 5 8 5c2 0 4 3 4 5Zm0 0c6 1 7-5 4-5-2 0-4 3-4 5Z",
  lantern: "M9 5h6m-3-2v2m-6 8c0-4 2-6 6-6s6 2 6 6-2 6-6 6-6-2-6-6Zm3 5h6m-3 1v3M12 8v10",
  design: "m8 14 9-10a2 2 0 0 1 3 3l-9 10m-3-3c-3-1-3 4-5 5 4 2 8 0 8-2Z",
  rename: "M10 5H4v14h6m4-14h6v14h-6m1-10 3 3-3 3m-9-3h12",
  account: "M9 8a3 3 0 1 0 6 0 3 3 0 0 0-6 0ZM5 20v-2c0-5 14-5 14 0v2z",
  presets:
    "M4 7h6m4 0h6M4 17h10m4 0h2M10 7a2 2 0 1 0 4 0 2 2 0 0 0-4 0Zm4 10a2 2 0 1 0 4 0 2 2 0 0 0-4 0Z",
  panels: "M4 5h7v14H4zM14 3h6v16h-6z",
  speed: "M4 18a9 9 0 1 1 16 0H4Zm8-3 4-5m-9 3h.01m5-5h.01",
  storage: "M3 5h18v14H3zM3 14h18m-5 2.5h.01m2.5 0h.01",
  stroller: "M3 9h3l3 7h9l3-7h-8V4a8 8 0 0 1 8 5M9 19h.01m9 0h.01",
  mail: "M3 5h18v14H3zM3 7l9 6 9-6",
  calendar: "M4 6h16v14H4zM4 10h16M8 4v4m8-4v4m-8 6h2m4 0h2m-8 3h2",
  invoice: "M6 4h12v16l-3-2-3 2-3-2-3 2zM9 8h6m-6 4h6",
  code: "m8 7-5 5 5 5m8-10 5 5-5 5m-3-13-2 16",
  search: "M5 10a5 5 0 1 0 10 0 5 5 0 0 0-10 0Zm9 4 6 6",
  shipping: "M4 8h16v12H4zM4 8l3-4h10l3 4m-8-4v8",
  voice: "M9 6a3 3 0 0 1 6 0v5a3 3 0 0 1-6 0V6Zm-3 4v1a6 6 0 0 0 12 0v-1m-6 7v4m-3 0h6",
  mobile: "M7 3h10a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Zm4 15h2",
  photos: "M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15 9h.01",
  notes: "M5 4h14v16H5zM9 8h6m-6 4h6m-6 4h4",
} as const;

type ThreadTitleSubject = keyof typeof symbols;

const subjects: ReadonlyArray<readonly [RegExp, ThreadTitleSubject]> = [
  [/\bdeal plans?\b/i, "deals"],
  [/\bplate\b/i, "plate"],
  [/\b(gifts?|gifting)\b/i, "gift"],
  [/\b(couplets?|lunar new year)\b/i, "lantern"],
  [/\b(panels?|split view)\b/i, "panels"],
  [/\b(ui polish|redesign|design|typography)\b/i, "design"],
  [/\b(title regeneration|regenerate title|rename)\b/i, "rename"],
  [/\b(accounts?|logins?|sign-in)\b/i, "account"],
  [/\b(presets?|model picker)\b/i, "presets"],
  [/\b(speed|latency|performance)\b/i, "speed"],
  [/\b(disk|storage)\b/i, "storage"],
  [/\b(stroller|mockingbird)\b/i, "stroller"],
  [/\b(email|gmail|inbox|mail)\b/i, "mail"],
  [/\b(calendar|scheduling|schedule)\b/i, "calendar"],
  [/\b(invoices?|receipts?|bills?)\b/i, "invoice"],
  [/\b(code|build|tests?|refactor)\b/i, "code"],
  [/\b(search|lookup|research)\b/i, "search"],
  [/\b(shipping|packaging|parcels?|3pl)\b/i, "shipping"],
  [/\b(voice|speech|dictation|transcription|audio)\b/i, "voice"],
  [/\b(ios|ipados|iphone|ipad|android|mobile)\b/i, "mobile"],
  [/\b(photos?|pictures?|photo library)\b/i, "photos"],
  [/\b(superhuman|newsletters?|follow-ups?)\b/i, "mail"],
  [/\batlas\b/i, "plate"],
];

export type ThreadTitleMark =
  | { readonly kind: "emoji"; readonly emoji: string }
  | {
      readonly kind: "svg";
      readonly subject: ThreadTitleSubject;
      readonly path: string;
      readonly detailPath: string | null;
    };

interface ThreadTitleProvenance {
  readonly titleRenamed?: boolean | undefined;
  readonly lastTitleRegeneration?:
    | { readonly status: ThreadTitleRegenerationStatus }
    | null
    | undefined;
}

function preservesEmoji(provenance: ThreadTitleProvenance): boolean {
  return provenance.titleRenamed === true || provenance.lastTitleRegeneration == null;
}

export function resolveThreadTitleText(title: string, provenance: ThreadTitleProvenance): string {
  return preservesEmoji(provenance) ? title : title.replace(leadingEmoji, "") || title;
}

export function resolveThreadTitlePresentation(
  title: string,
  provenance: ThreadTitleProvenance,
): { readonly displayTitle: string; readonly mark: ThreadTitleMark } {
  const prefix = leadingEmoji.exec(title);
  const displayTitle = prefix ? title.slice(prefix[0].length) || title : title;
  if (prefix?.[1] && displayTitle !== title && preservesEmoji(provenance)) {
    return { displayTitle, mark: { kind: "emoji", emoji: prefix[1] } };
  }

  const subject = subjects.find(([pattern]) => pattern.test(displayTitle))?.[1] ?? "notes";
  const detailPath = /\b(review|check|verify)\b/i.test(displayTitle)
    ? "m15 19 2 2 4-4"
    : /\b(fix|repair)\b/i.test(displayTitle)
      ? "M15 19h6m-3-3v6"
      : null;
  return { displayTitle, mark: { kind: "svg", subject, path: symbols[subject], detailPath } };
}
