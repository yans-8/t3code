import type { LinkPreview, PublicLinkCard } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import {
  BriefcaseBusinessIcon,
  CircleAlertIcon,
  ExternalLinkIcon,
  LinkIcon,
  MailIcon,
  MessageSquareIcon,
  XIcon,
} from "lucide-react";

import {
  type LinkPreviewEntry,
  dismissLinkPreview,
  linkPreviewsInPrompt,
  useLinkPreviewStore,
} from "../../lib/linkPreviewStore";
import { previewableLinkSource } from "../../lib/linkPreview";
import { ensureLocalApi } from "../../localApi";
import { formatRelativeTimeLabel } from "../../timestampFormat";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Spinner } from "../ui/spinner";
import { toastManager } from "../ui/toast";

const SHOWN_MESSAGES = 3;

function safeUrlHostname(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

function SourceIcon({ source }: { readonly source: string }) {
  const className = "size-3.5 shrink-0 text-secondary-label";
  switch (source) {
    case "superhuman":
      return <MailIcon aria-hidden="true" className={className} />;
    case "slack":
      return <MessageSquareIcon aria-hidden="true" className={className} />;
    case "linkedin":
      return <BriefcaseBusinessIcon aria-hidden="true" className={className} />;
    default:
      return <LinkIcon aria-hidden="true" className={className} />;
  }
}

function PreviewBody({ preview }: { readonly preview: LinkPreview }) {
  const messages = useMessages();
  // A `when` that is not a date is shown as the command wrote it.
  const when =
    preview.when === null
      ? null
      : formatRelativeTimeLabel(preview.when, undefined, messages) || preview.when;
  const lastMessages = preview.messages.slice(-SHOWN_MESSAGES);
  return (
    <>
      <div className="flex min-w-0 items-center gap-2">
        <span className="min-w-0 flex-1 truncate font-medium">{preview.title}</span>
        {when === null ? null : (
          <span className="shrink-0 text-xs text-secondary-label">{when}</span>
        )}
      </div>
      {preview.people.length > 0 ? (
        <div className="truncate text-xs text-secondary-label">{preview.people.join(", ")}</div>
      ) : null}
      {lastMessages.length > 0 ? (
        <ul className="mt-0.5 flex flex-col gap-0.5 text-xs">
          {lastMessages.map((message) => (
            <li
              key={`${message.at ?? ""}\u0000${message.from}\u0000${message.text}`}
              className="truncate"
            >
              {message.from === "" ? null : <span className="font-medium">{message.from}: </span>}
              <span className="text-secondary-label">{message.text}</span>
            </li>
          ))}
        </ul>
      ) : preview.summary !== null ? (
        <div className="line-clamp-2 text-xs text-secondary-label">{preview.summary}</div>
      ) : null}
    </>
  );
}

function LinkPreviewCard({
  entry,
  onDismiss,
}: {
  readonly entry:
    | LinkPreviewEntry
    | { readonly url: string; readonly status: "ready"; readonly preview: LinkPreview };
  readonly onDismiss?: () => void;
}) {
  const gt = useGT();
  const source = entry.status === "ready" ? entry.preview.source : previewableLinkSource(entry.url);
  const sourceLabel =
    source === "superhuman"
      ? "Superhuman"
      : source === "slack"
        ? "Slack"
        : source === "linkedin"
          ? "LinkedIn"
          : ((entry.status === "ready" ? entry.preview.siteName : undefined) ??
            safeUrlHostname(entry.url));
  const openLink = () => {
    void ensureLocalApi()
      .shell.openExternal(entry.url)
      .catch(() => {
        toastManager.add({ type: "error", title: gt`Could not open the source link` });
      });
  };
  return (
    <div
      data-link-preview-card={entry.status}
      className="flex min-w-0 items-start gap-2 rounded-lg border border-border/70 px-2.5 py-1.5 text-sm text-foreground"
    >
      <span className="mt-0.5 flex shrink-0 items-center">
        <SourceIcon source={source ?? ""} />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        {entry.status !== "ready" || entry.preview.title !== sourceLabel ? (
          <span className="truncate text-xs text-secondary-label">{sourceLabel}</span>
        ) : null}
        {entry.status === "ready" ? (
          <PreviewBody preview={entry.preview} />
        ) : (
          <div className="flex min-w-0 items-center gap-2">
            {entry.status === "loading" ? (
              <Spinner className="size-3.5 shrink-0" />
            ) : (
              <SharedTooltipTrigger
                render={<span className="flex shrink-0 items-center" />}
                label={entry.reason ?? gt`The preview could not be read.`}
              >
                <CircleAlertIcon aria-hidden="true" className="size-3.5 text-secondary-label" />
              </SharedTooltipTrigger>
            )}
            <span className="shrink-0 text-secondary-label">
              {entry.status === "loading" ? gt`Reading link…` : gt`Preview unavailable`}
            </span>
            <span className="min-w-0 flex-1 truncate text-xs text-secondary-label">
              {entry.url}
            </span>
          </div>
        )}
      </div>
      {entry.status === "ready" && entry.preview.thumbnail ? (
        <img
          src={entry.preview.thumbnail}
          alt=""
          width={48}
          height={48}
          decoding="async"
          loading="lazy"
          referrerPolicy="no-referrer"
          className="size-12 shrink-0 self-center rounded-md object-cover"
          onError={(event) => {
            event.currentTarget.hidden = true;
          }}
        />
      ) : null}
      <SharedTooltipTrigger
        label={gt`Open source link`}
        render={
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label={gt`Open source link`}
            onClick={openLink}
          >
            <ExternalLinkIcon />
          </Button>
        }
      />
      {onDismiss ? (
        <SharedTooltipTrigger
          label={gt`Remove link preview`}
          render={
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              onClick={onDismiss}
              aria-label={gt`Remove link preview`}
            >
              <XIcon />
            </Button>
          }
        />
      ) : null}
    </div>
  );
}

/** Previews shown while their link is still in the composer. */
export function ComposerLinkPreviewCards({
  draftKey,
  prompt,
}: {
  readonly draftKey: string;
  readonly prompt: string;
}) {
  const entries = useLinkPreviewStore((state) => state.byDraft[draftKey]);
  const visible = linkPreviewsInPrompt(entries, prompt);
  if (visible.length === 0) return null;
  return (
    <div className="mb-3 flex flex-col gap-1.5" data-testid="composer-link-previews">
      {visible.map((entry) => (
        <LinkPreviewCard
          key={entry.url}
          entry={entry}
          onDismiss={() => dismissLinkPreview(draftKey, entry.url)}
        />
      ))}
    </div>
  );
}

export function SentPublicLinkCards({ cards }: { readonly cards: ReadonlyArray<PublicLinkCard> }) {
  return (
    <div className="mt-2 flex min-w-0 flex-col gap-1.5" data-testid="sent-link-previews">
      {cards.map((card) => (
        <LinkPreviewCard
          key={card.url}
          entry={{
            url: card.url,
            status: "ready",
            preview: {
              ...card,
              source: "web",
              people: [],
              when: null,
              messages: [],
            },
          }}
        />
      ))}
    </div>
  );
}
