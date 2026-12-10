import {
  LINK_CARD_BRAND_COLORS,
  resolvePullRequestFacts,
  type LinkCardDescription,
  type LinkCardService,
} from "@t3tools/client-runtime/personal/link-cards";
import type { LinkPreviewEntry } from "@t3tools/client-runtime/personal/link-preview";
import type { PublicLinkCard, PullRequestSummary } from "@t3tools/contracts";
import { formatDiffCount } from "@t3tools/client-runtime/diff-count";
import { Image } from "expo-image";
import { useGT } from "gt-react-native";
import { Platform, Pressable, Share, View } from "react-native";

import { SymbolView, type AppSymbolName } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import * as Haptics from "../../../lib/appHaptics";
import { PullRequestGlyph } from "../../pull-requests/pullRequestGlyphs";
import { cn } from "../../../lib/cn";
import { tryOpenWebLink } from "../../../lib/openExternalUrl";
import { useKnownPullRequestSummary } from "../../../state/use-thread-pr";

export function LinkPreviewCard(props: {
  readonly entry: LinkPreviewEntry | PublicLinkCard;
  readonly onRemove?: () => void;
  readonly inCarousel?: boolean;
}) {
  const gt = useGT();
  const { entry } = props;
  const draft = "status" in entry ? entry : null;
  const draftPreview = draft?.status === "ready" ? draft.preview : null;
  const preview = "status" in entry ? draftPreview : entry;
  const site = preview?.siteName;
  const title =
    preview?.title ??
    (draft?.status === "loading" ? gt`Reading link…` : gt`No preview for this link`);
  const detail = preview
    ? draftPreview && draftPreview.source !== "web"
      ? [draftPreview.source, draftPreview.when, draftPreview.people.join(", ")]
          .filter(Boolean)
          .join(" · ")
      : preview.summary
    : draft?.status === "unavailable"
      ? (draft.reason ?? entry.url)
      : entry.url;
  return (
    <View
      className={cn(
        "flex-row items-center rounded-xl border border-border bg-card",
        props.inCarousel && "w-72",
      )}
    >
      <Pressable
        accessibilityRole="link"
        className="min-h-11 min-w-0 flex-1 flex-row items-center gap-2 px-3 py-2"
        onPress={() => void tryOpenWebLink(entry.url)}
      >
        <View className="min-w-0 flex-1 gap-0.5">
          {site && site !== title ? (
            <Text numberOfLines={1} className="text-xs text-foreground-muted">
              {site}
            </Text>
          ) : null}
          <Text numberOfLines={2} className="font-t3-medium text-sm text-foreground">
            {title}
          </Text>
          {detail ? (
            <Text numberOfLines={2} className="text-xs text-foreground-muted">
              {detail}
            </Text>
          ) : null}
        </View>
        {preview?.thumbnail ? (
          <Image
            accessible={false}
            source={preview.thumbnail}
            contentFit="cover"
            style={{ width: 48, height: 48, borderRadius: 8 }}
          />
        ) : null}
      </Pressable>
      {props.onRemove ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Remove link preview`}
          className="size-11 items-center justify-center self-start"
          onPress={props.onRemove}
        >
          <SymbolView name="xmark" size={12} tintColorClassName="accent-foreground-muted" />
        </Pressable>
      ) : null}
    </View>
  );
}

/** Each service's tile: a system symbol on its brand color; plain web links get a neutral tile. */
const LINK_CARD_ICONS: Record<LinkCardService, AppSymbolName> = {
  "google-slides": { ios: "rectangle.on.rectangle.angled", android: "desktop_windows" },
  "google-docs": "doc.text",
  "google-sheets": { ios: "tablecells", android: "public" },
  "google-drive": "doc",
  artifact: { ios: "macwindow", android: "desktop_windows" },
  "github-pull": PullRequestGlyph.pullRequest,
  "github-issue": "git.issue",
  github: "chevron.left.forwardslash.chevron.right",
  vercel: { ios: "triangle.fill", android: "public" },
  notion: { ios: "doc.richtext", android: "edit" },
  figma: "paintbrush",
  loom: "play.fill",
  youtube: { ios: "play.rectangle.fill", android: "public" },
  web: "globe",
};

/** The card's soft lift, matching the Needs you cards. */
export const REPLY_LINK_CARD_SHADOW = {
  shadowColor: "#14171B",
  shadowOpacity: 0.06,
  shadowRadius: 6,
  shadowOffset: { width: 0, height: 1 },
  elevation: 1,
} as const;

function useLinkCardText(card: LinkCardDescription) {
  const gt = useGT();
  const repo = card.repo ?? "";
  const number = card.number ?? 0;
  switch (card.service) {
    case "google-slides":
      return { subtitle: gt`Google Slides`, fallback: gt`Presentation` };
    case "google-docs":
      return { subtitle: gt`Google Docs`, fallback: gt`Document` };
    case "google-sheets":
      return { subtitle: gt`Google Sheets`, fallback: gt`Spreadsheet` };
    case "google-drive":
      return { subtitle: gt`Google Drive`, fallback: gt`File` };
    case "artifact":
      return { subtitle: gt`Artifact`, fallback: gt`Claude artifact` };
    case "github-pull":
      return {
        subtitle: gt`GitHub pull request #${{ number }} · ${{ repo }}`,
        fallback: gt`Pull request`,
      };
    case "github-issue":
      return { subtitle: gt`GitHub issue #${{ number }} · ${{ repo }}`, fallback: gt`Issue` };
    case "github":
      return { subtitle: gt`GitHub`, fallback: repo };
    case "vercel":
      return { subtitle: gt`Vercel`, fallback: card.host };
    case "notion":
      return { subtitle: gt`Notion`, fallback: gt`Notion page` };
    case "figma":
      return { subtitle: gt`Figma`, fallback: gt`Figma file` };
    case "loom":
      return { subtitle: gt`Loom`, fallback: gt`Loom video` };
    case "youtube":
      return { subtitle: gt`YouTube`, fallback: gt`YouTube video` };
    case "web":
      return { subtitle: card.host, fallback: card.host };
  }
}

/**
 * What the app already knows about a linked pull request: state, checks, review and size. Only
 * facts a stored summary holds; nothing here asks the host.
 */
function PullRequestFacts(props: { readonly summary: PullRequestSummary }) {
  const gt = useGT();
  const facts = resolvePullRequestFacts(props.summary);
  const state =
    facts.state === "merged"
      ? { label: gt`Merged`, className: "text-adaptive-violet-700-300" }
      : facts.state === "closed"
        ? { label: gt`Closed`, className: "text-adaptive-rose-700-300" }
        : facts.state === "draft"
          ? { label: gt`Draft`, className: "text-foreground-muted" }
          : { label: gt`Open`, className: "text-adaptive-emerald-700-300" };
  const checks =
    facts.checks === null
      ? null
      : facts.checks === "passing"
        ? { label: gt`Checks passed`, className: "text-adaptive-emerald-700-300" }
        : facts.checks === "failing"
          ? { label: gt`Checks failing`, className: "text-adaptive-rose-700-300" }
          : { label: gt`Checks running`, className: "text-foreground-muted" };
  const review =
    facts.review === "approved"
      ? gt`Approved`
      : facts.review === "changes-requested"
        ? gt`Changes requested`
        : null;
  return (
    <View className="flex-row flex-wrap items-center gap-x-1.5">
      <Text className={cn("font-t3-medium text-xs", state.className)}>{state.label}</Text>
      {checks ? (
        <Text className={cn("text-xs", checks.className)}>{`· ${checks.label}`}</Text>
      ) : null}
      {facts.hasDiffStats ? (
        <Text className="text-xs tabular-nums text-foreground-muted">
          {"· "}
          <Text className="text-adaptive-emerald-700-300">
            +{formatDiffCount(facts.additions)}
          </Text>{" "}
          <Text className="text-adaptive-rose-700-300">−{formatDiffCount(facts.deletions)}</Text>
        </Text>
      ) : null}
      {review ? <Text className="text-xs text-foreground-muted">{`· ${review}`}</Text> : null}
    </View>
  );
}

/** A link from an assistant reply as a card under its paragraph, with Open and Share. */
export function ReplyLinkCard(props: { readonly card: LinkCardDescription }) {
  const gt = useGT();
  const { card } = props;
  const tile = {
    icon: LINK_CARD_ICONS[card.service],
    color: LINK_CARD_BRAND_COLORS[card.service],
  };
  const { subtitle, fallback } = useLinkCardText(card);
  const pullRequest = useKnownPullRequestSummary(
    card.service === "github-pull" && card.repo !== undefined && card.number !== undefined
      ? { host: card.host, repository: card.repo, number: card.number }
      : null,
  );
  // The pull request's own title beats a bare `owner/repo#12` read from the URL.
  const title =
    pullRequest !== undefined &&
    (card.title === null || card.title === `${card.repo}#${card.number}`)
      ? pullRequest.title
      : (card.title ?? fallback);
  const open = () => {
    void Haptics.selectionAsync();
    void tryOpenWebLink(card.url);
  };
  return (
    <View
      className="my-1.5 min-w-0 flex-row items-center gap-3 border border-border bg-card px-3 py-3"
      style={[{ borderRadius: 18, borderCurve: "continuous" }, REPLY_LINK_CARD_SHADOW]}
    >
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={`${title}, ${subtitle}`}
        className="min-w-0 flex-1 flex-row items-center gap-3 active:opacity-70"
        onPress={open}
      >
        <View
          className={cn(
            "size-12 shrink-0 items-center justify-center rounded-xl",
            tile.color === null ? "border border-border bg-subtle" : "border border-border",
          )}
          style={tile.color === null ? undefined : { backgroundColor: tile.color }}
        >
          {tile.color === null ? (
            <SymbolView name={tile.icon} size={22} tintColorClassName="accent-foreground-muted" />
          ) : (
            <SymbolView name={tile.icon} size={22} tintColor="#FFFFFF" />
          )}
        </View>
        <View className="min-w-0 flex-1 gap-0.5">
          <Text numberOfLines={2} className="font-t3-medium text-base text-foreground">
            {title}
          </Text>
          <Text numberOfLines={1} className="text-xs text-foreground-muted">
            {subtitle}
          </Text>
          {pullRequest ? <PullRequestFacts summary={pullRequest} /> : null}
        </View>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`Open ${{ title }}`}
        hitSlop={4}
        className="min-h-9 items-center justify-center rounded-full bg-secondary px-3.5 active:opacity-70"
        onPress={open}
      >
        <Text className="font-t3-medium text-sm text-secondary-foreground">{gt`Open`}</Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`Share`}
        hitSlop={4}
        className="size-9 items-center justify-center rounded-full bg-secondary active:opacity-70"
        onPress={() => {
          void Haptics.selectionAsync();
          Share.share(Platform.OS === "ios" ? { url: card.url } : { message: card.url }).catch(
            (cause: unknown) => console.error("Failed to share link.", cause),
          );
        }}
      >
        <SymbolView
          name="square.and.arrow.up"
          size={15}
          tintColorClassName="accent-secondary-foreground"
        />
      </Pressable>
    </View>
  );
}
