import * as Schema from "effect/Schema";

import { TrimmedString } from "./baseSchemas.ts";

const LINK_PREVIEW_URL_MAX_LENGTH = 2048;
/** Messages past this many are dropped; the composer shows only the last few. */
export const LINK_PREVIEW_MESSAGE_LIMIT = 20;

export type PreviewableLinkSource = "superhuman" | "slack" | "linkedin" | "web";

const PREVIEWABLE_DOMAINS: ReadonlyArray<readonly [string, PreviewableLinkSource]> = [
  ["superhuman.com", "superhuman"],
  ["slack.com", "slack"],
  ["linkedin.com", "linkedin"],
];

/** The service a web link belongs to, matching the domain and any of its subdomains. */
export function previewableLinkSource(rawUrl: string): PreviewableLinkSource | null {
  if (rawUrl.length > LINK_PREVIEW_URL_MAX_LENGTH) return null;
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }
  if ((url.protocol !== "https:" && url.protocol !== "http:") || url.username || url.password)
    return null;
  const host = url.hostname.toLowerCase().replace(/\.$/u, "");
  for (const [domain, source] of PREVIEWABLE_DOMAINS) {
    if (host === domain || host.endsWith(`.${domain}`)) return source;
  }
  return "web";
}

export const LinkPreviewInput = Schema.Struct({
  /** Only web links, so the command never receives something it could read as an option. */
  url: TrimmedString.check(
    Schema.isMaxLength(LINK_PREVIEW_URL_MAX_LENGTH),
    Schema.isPattern(/^https?:\/\/\S+$/iu),
  ),
});
export type LinkPreviewInput = typeof LinkPreviewInput.Type;

export const LinkPreviewMessage = Schema.Struct({
  from: Schema.String,
  /** When the message was sent, as the command wrote it (ISO 8601 when it follows the contract). */
  at: Schema.NullOr(Schema.String),
  text: Schema.String,
});
export type LinkPreviewMessage = typeof LinkPreviewMessage.Type;

/**
 * What the server or configured command read behind a pasted link.
 * see docs/user/link-previews.md for the command's output contract.
 */
export const LinkPreview = Schema.Struct({
  url: Schema.String,
  /** `superhuman`, `slack`, `linkedin`, or another name the command chose. */
  source: Schema.String,
  title: Schema.String,
  siteName: Schema.optionalKey(Schema.String),
  /** Small raster image fetched by the host and embedded without a client-side request. */
  thumbnail: Schema.optionalKey(
    Schema.String.check(
      Schema.isMaxLength(525000),
      Schema.isPattern(/^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/u),
    ),
  ),
  /** Display without appending the preview contents to the provider prompt. */
  displayOnly: Schema.optionalKey(Schema.Literal(true)),
  people: Schema.Array(Schema.String),
  when: Schema.NullOr(Schema.String),
  /** Oldest first, as the command listed them. */
  messages: Schema.Array(LinkPreviewMessage),
  summary: Schema.NullOr(Schema.String),
});
export type LinkPreview = typeof LinkPreview.Type;

export const PUBLIC_LINK_CARDS_PER_MESSAGE = 10;
export const PUBLIC_LINK_CARD_THUMBNAIL_MAX_CHARS = 12_000;

export const PublicLinkCard = Schema.Struct({
  url: LinkPreviewInput.fields.url.check(
    Schema.makeFilter((url) => previewableLinkSource(url) === "web"),
  ),
  title: Schema.String.check(Schema.isMaxLength(200)),
  siteName: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(255))),
  summary: Schema.NullOr(Schema.String.check(Schema.isMaxLength(300))),
  thumbnail: Schema.optionalKey(
    LinkPreview.fields.thumbnail.schema.check(
      Schema.isMaxLength(PUBLIC_LINK_CARD_THUMBNAIL_MAX_CHARS),
    ),
  ),
});
export type PublicLinkCard = typeof PublicLinkCard.Type;

export const LinkPreviewFailure = Schema.Literals([
  "not-configured",
  "invalid-command",
  "failed",
  "timed-out",
  "output-too-large",
  "invalid-output",
]);
export type LinkPreviewFailure = typeof LinkPreviewFailure.Type;

export class LinkPreviewError extends Schema.TaggedError<LinkPreviewError>()("LinkPreviewError", {
  reason: LinkPreviewFailure,
  exitCode: Schema.optional(Schema.Number),
  cause: Schema.optional(Schema.Defect()),
}) {
  override get message(): string {
    switch (this.reason) {
      case "not-configured":
        return "No link preview command is set in Settings.";
      case "invalid-command":
        return "The link preview command must be an absolute path to a program.";
      case "failed":
        return this.exitCode === undefined
          ? "The link preview command could not be run."
          : `The link preview command exited with code ${this.exitCode}.`;
      case "timed-out":
        return "The link preview command took too long and was stopped.";
      case "output-too-large":
        return "The link preview command printed more output than T3 Code accepts.";
      case "invalid-output":
        return "The link preview command did not print the expected JSON.";
    }
  }
}
