import account from "./thread-title-illustrations/account.svg?url";
import calendar from "./thread-title-illustrations/calendar.svg?url";
import code from "./thread-title-illustrations/code.svg?url";
import deals from "./thread-title-illustrations/deals.svg?url";
import design from "./thread-title-illustrations/design.svg?url";
import gift from "./thread-title-illustrations/gift.svg?url";
import invoice from "./thread-title-illustrations/invoice.svg?url";
import lantern from "./thread-title-illustrations/lantern.svg?url";
import mail from "./thread-title-illustrations/mail.svg?url";
import mobile from "./thread-title-illustrations/mobile.svg?url";
import notes from "./thread-title-illustrations/notes.svg?url";
import panels from "./thread-title-illustrations/panels.svg?url";
import photos from "./thread-title-illustrations/photos.svg?url";
import plate from "./thread-title-illustrations/plate.svg?url";
import presets from "./thread-title-illustrations/presets.svg?url";
import rename from "./thread-title-illustrations/rename.svg?url";
import search from "./thread-title-illustrations/search.svg?url";
import shipping from "./thread-title-illustrations/shipping.svg?url";
import speed from "./thread-title-illustrations/speed.svg?url";
import storage from "./thread-title-illustrations/storage.svg?url";
import stroller from "./thread-title-illustrations/stroller.svg?url";
import voice from "./thread-title-illustrations/voice.svg?url";

import twemojiKeys from "./twemoji/keys.txt?raw";

// Local Twemoji artwork uses the pin and license recorded in third-party-licenses.config.json.
const twemojiSprites = import.meta.glob<string>("./twemoji/*.svg", {
  eager: true,
  import: "default",
  query: "?url&no-inline",
});
const availableTwemoji = new Set(twemojiKeys.trim().split(" "));

const leadingEmoji =
  /^((?:\p{Regional_Indicator}{2}|[#*0-9]\uFE0F?\u20E3|\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})*(?:\u200D\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})*)*(?:[\u{E0020}-\u{E007E}]+\u{E007F})?))(?:\s+|$)/u;

const illustrations = {
  account,
  calendar,
  code,
  deals,
  design,
  gift,
  invoice,
  lantern,
  mail,
  mobile,
  notes,
  panels,
  photos,
  plate,
  presets,
  rename,
  search,
  shipping,
  speed,
  storage,
  stroller,
  voice,
} as const;

type Symbol = keyof typeof illustrations;

const subjects: ReadonlyArray<readonly [RegExp, Symbol]> = [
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

export function titleWithoutEmoji(title: string): string {
  return title.replace(leadingEmoji, "");
}

export function ThreadTitleIcon({ title }: { readonly title: string }) {
  const emoji = leadingEmoji.exec(title)?.[1];
  if (emoji) {
    const codepoints = [...emoji].map((character) => character.codePointAt(0)!.toString(16));
    const exact = codepoints.join("-");
    const key = availableTwemoji.has(exact)
      ? exact
      : codepoints.filter((codepoint) => codepoint !== "fe0f").join("-");
    if (availableTwemoji.has(key)) {
      const group = codepoints[0]!.slice(0, -1) || "0";
      const spriteGroup = key.includes("-") ? `${group}-sequence` : group;
      const sprite = twemojiSprites[`./twemoji/twemoji-${spriteGroup}.svg`];
      return (
        <svg
          aria-hidden
          data-thread-title-icon={key}
          className="size-4 shrink-0"
          width={16}
          height={16}
        >
          <use href={`${sprite}#e${key}`} width={16} height={16} />
        </svg>
      );
    }
    return (
      <span aria-hidden className="inline-flex size-4 shrink-0 items-center justify-center text-xs">
        {emoji}
      </span>
    );
  }

  const subject =
    subjects.find(([pattern]) => pattern.test(titleWithoutEmoji(title)))?.[1] ?? "notes";
  return (
    <img
      aria-hidden
      alt=""
      data-thread-title-icon={subject}
      className="size-4 shrink-0 object-contain"
      draggable={false}
      width={16}
      height={16}
      src={illustrations[subject]}
    />
  );
}
