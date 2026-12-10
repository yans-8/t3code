import { useAtomValue } from "@effect/atom-react";
import {
  replyLinkCards,
  type LinkCardDescription,
  type LinkCardService,
} from "@t3tools/client-runtime/personal/link-cards";
import {
  changedFilesCard,
  replyImagePaths,
  taskProgress,
} from "@t3tools/client-runtime/personal/reply-cards";
import { resolveViewedImageAsset } from "@t3tools/client-runtime/work-log/presentation";
import type { PullRequestSummary, RunId, ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react";
import {
  AppWindowIcon,
  CheckIcon,
  CircleDotIcon,
  CodeIcon,
  CopyIcon,
  FileDiffIcon,
  FileIcon,
  FileTextIcon,
  GlobeIcon,
  NotebookTextIcon,
  PenToolIcon,
  PlayIcon,
  PresentationIcon,
  SheetIcon,
  TriangleIcon,
  YoutubeIcon,
  type LucideIcon,
} from "lucide-react";
import { use, type MouseEvent } from "react";

import { useOpenLink } from "../../browser/useOpenLink";
import { useDiffPanelStore } from "../../diffPanelStore";
import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { cn } from "../../lib/utils";
import { useRightPanelStore } from "../../rightPanelStore";
import { useQuietThreadShell } from "../../state/entities";
import { environmentThreadDetails } from "../../state/threads";
import { useLinkedThreadPullRequestSummary } from "../../state/pullRequests";
import { PullRequestGlyph } from "../pullRequest/pullRequestIcons";
import { Button } from "../ui/button";
import { ChatMarkdownAssetImage } from "./ChatMarkdownMedia";
import { DiffStatLabel } from "./DiffStatLabel";
import { TimelineRowCtx } from "./timelineRowContext";

/** The shared frame of every card under a reply. */
const REPLY_CARD_CLASS =
  "rounded-xl border border-border/70 bg-card text-start shadow-xs/5 not-dark:bg-clip-padding";

/** Each service's tile: an icon on its brand color; plain web links get a neutral tile. */
const LINK_CARD_TILES: Record<
  LinkCardService,
  {
    readonly Icon: LucideIcon;
    readonly color: string | null;
    readonly darkClassName?: string;
  }
> = {
  "google-slides": { Icon: PresentationIcon, color: "#F4B400" },
  "google-docs": { Icon: FileTextIcon, color: "#4285F4" },
  "google-sheets": { Icon: SheetIcon, color: "#0F9D58" },
  "google-drive": { Icon: FileIcon, color: "#1FA463" },
  artifact: { Icon: AppWindowIcon, color: "#D97757" },
  "github-pull": { Icon: PullRequestGlyph.pullRequest, color: "#1F883D" },
  "github-issue": { Icon: CircleDotIcon, color: "#1F883D" },
  github: {
    Icon: CodeIcon,
    color: "#24292F",
    darkClassName: "dark:ring-1 dark:ring-inset dark:ring-white/15",
  },
  vercel: {
    Icon: TriangleIcon,
    color: "#000000",
    darkClassName: "dark:!bg-white dark:!text-black dark:ring-1 dark:ring-inset dark:ring-white/15",
  },
  notion: {
    Icon: NotebookTextIcon,
    color: "#37352F",
    darkClassName: "dark:ring-1 dark:ring-inset dark:ring-white/15",
  },
  figma: { Icon: PenToolIcon, color: "#A259FF" },
  loom: { Icon: PlayIcon, color: "#625DF5" },
  youtube: { Icon: YoutubeIcon, color: "#FF0000" },
  web: { Icon: GlobeIcon, color: null },
};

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
function PullRequestFacts({ summary }: { readonly summary: PullRequestSummary }) {
  const gt = useGT();
  const state =
    summary.state === "merged"
      ? { label: gt`Merged`, className: "text-info-foreground" }
      : summary.state === "closed"
        ? { label: gt`Closed`, className: "text-destructive-foreground" }
        : summary.isDraft
          ? { label: gt`Draft`, className: "text-muted-foreground" }
          : { label: gt`Open`, className: "text-success-foreground" };
  const checks =
    summary.state !== "open" || !summary.checksState
      ? null
      : summary.checksState === "passing"
        ? { label: gt`Checks passed`, className: "text-success-foreground" }
        : summary.checksState === "failing"
          ? { label: gt`Checks failing`, className: "text-destructive-foreground" }
          : { label: gt`Checks running`, className: "text-muted-foreground" };
  const review =
    summary.state !== "open"
      ? null
      : summary.reviewDecision === "approved"
        ? gt`Approved`
        : summary.reviewDecision === "changes-requested"
          ? gt`Changes requested`
          : null;
  const sized = summary.additions !== undefined || summary.deletions !== undefined;
  return (
    <span className="flex flex-wrap items-center gap-x-1.5 text-xs" data-reply-pr-facts="">
      <span className={cn("font-medium", state.className)}>{state.label}</span>
      {checks ? <span className={checks.className}>· {checks.label}</span> : null}
      {sized ? (
        <span className="inline-flex items-center gap-1 text-muted-foreground">
          ·
          <DiffStatLabel
            layout="inline"
            additions={summary.additions ?? 0}
            deletions={summary.deletions ?? 0}
          />
        </span>
      ) : null}
      {review ? <span className="text-muted-foreground">· {review}</span> : null}
    </span>
  );
}

function ReplyLinkCard({ card }: { readonly card: LinkCardDescription }) {
  const gt = useGT();
  const ctx = use(TimelineRowCtx);
  const openLink = useOpenLink(ctx.threadRef);
  const { copyToClipboard, isCopied } = useCopyToClipboard();
  const projectId = useQuietThreadShell(ctx.threadRef)?.projectId ?? null;
  const tile = LINK_CARD_TILES[card.service];
  const { subtitle, fallback } = useLinkCardText(card);
  const pullRequest = useLinkedThreadPullRequestSummary(
    ctx.threadRef?.environmentId ?? null,
    projectId,
    card.service === "github-pull" && card.repo !== undefined && card.number !== undefined
      ? { host: card.host, repository: card.repo, number: card.number }
      : null,
  );
  // The pull request's own title beats a bare `owner/repo#12` read from the URL.
  const title =
    pullRequest !== null && (card.title === null || card.title === `${card.repo}#${card.number}`)
      ? pullRequest.title
      : (card.title ?? fallback);
  const open = (event: MouseEvent<HTMLElement>) => {
    event.preventDefault();
    if (card.service === "github-pull" || card.service === "github-issue") {
      ctx.openPullRequest(event, card.url);
      return;
    }
    void openLink(card.url, { event }).catch((error: unknown) => console.error(error));
  };
  const { Icon } = tile;
  return (
    <div
      className={cn(REPLY_CARD_CLASS, "flex min-w-0 items-center gap-3 px-3 py-2.5")}
      data-reply-link-card={card.service}
    >
      <a
        href={card.url}
        onClick={open}
        className="flex min-w-0 flex-1 items-center gap-3 rounded-md focus-visible:outline-2 focus-visible:outline-ring"
        aria-label={`${title}, ${subtitle}`}
      >
        <span
          aria-hidden="true"
          className={cn(
            "flex size-10 shrink-0 items-center justify-center rounded-lg",
            tile.color === null
              ? "border border-border bg-muted text-muted-foreground"
              : "text-white",
            tile.darkClassName,
          )}
          style={tile.color === null ? undefined : { backgroundColor: tile.color }}
        >
          <Icon className="size-5" />
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="line-clamp-2 text-sm font-medium text-foreground">{title}</span>
          <span className="truncate text-xs text-muted-foreground">{subtitle}</span>
          {pullRequest ? <PullRequestFacts summary={pullRequest} /> : null}
        </span>
      </a>
      <Button variant="secondary" size="compact" onClick={open}>
        {gt`Open`}
      </Button>
      <Button
        variant="ghost-muted"
        size="icon-xs"
        aria-label={isCopied ? gt`Link copied` : gt`Copy link`}
        onClick={() => copyToClipboard(card.url, undefined)}
      >
        {isCopied ? <CheckIcon aria-hidden /> : <CopyIcon aria-hidden />}
      </Button>
    </div>
  );
}

/** Each file the reply's turn changed with +/− counts and a change bar; a click opens its diff. */
function ReplyFilesChangedCard({
  threadRef,
  runId,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly runId: RunId;
}) {
  const gt = useGT();
  const summary = useAtomValue(environmentThreadDetails.checkpointSummariesAtom(threadRef), (all) =>
    all.findLast((candidate) => candidate.runId === runId),
  );
  const card = summary ? changedFilesCard(summary) : null;
  if (!card) return null;
  const openDiff = (filePath?: string) => {
    useDiffPanelStore.getState().selectTurn(threadRef, runId, filePath);
    useRightPanelStore.getState().open(threadRef, "diff");
  };
  const count = card.totals.count;
  return (
    <section
      className={cn(REPLY_CARD_CLASS, "overflow-hidden")}
      aria-label={gt`Files changed`}
      data-reply-files-changed=""
    >
      <button
        type="button"
        className="flex w-full items-center gap-2 px-3 py-2 text-start text-xs hover:bg-accent/50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
        onClick={() => openDiff()}
      >
        <FileDiffIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate font-medium text-foreground">
          {count === 1 ? gt`1 file changed` : gt`${{ count }} files changed`}
        </span>
        <DiffStatLabel
          layout="inline"
          additions={card.totals.additions}
          deletions={card.totals.deletions}
        />
      </button>
      <ul className="border-t border-border/60">
        {card.files.map((file) => (
          <li key={file.path}>
            <button
              type="button"
              aria-label={gt`Open the diff of ${{ path: file.path }}, ${{ additions: file.additions }} added, ${{ deletions: file.deletions }} removed`}
              className="grid w-full grid-cols-[minmax(0,1fr)_auto_3rem] items-center gap-3 px-3 py-1 text-start text-xs hover:bg-accent/50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
              onClick={() => openDiff(file.path)}
            >
              <span className="flex min-w-0 items-baseline gap-1.5 font-mono">
                <span className="shrink-0 text-foreground">{file.name}</span>
                {file.folder ? (
                  <span className="min-w-0 truncate text-muted-foreground" dir="rtl">
                    <bdi>{file.folder}</bdi>
                  </span>
                ) : null}
              </span>
              <DiffStatLabel additions={file.additions} deletions={file.deletions} />
              <span
                aria-hidden="true"
                className="flex h-1.5 w-12 overflow-hidden rounded-full bg-muted"
              >
                <span
                  className="h-full bg-diff-addition-foreground"
                  style={{ width: `${file.additionShare * 100}%` }}
                />
                <span
                  className="h-full bg-diff-deletion-foreground"
                  style={{ width: `${file.deletionShare * 100}%` }}
                />
              </span>
            </button>
          </li>
        ))}
      </ul>
      {card.hiddenCount > 0 ? (
        <button
          type="button"
          className="w-full border-t border-border/60 px-3 py-1.5 text-start text-xs text-muted-foreground hover:bg-accent/50 hover:text-foreground"
          onClick={() => openDiff()}
        >
          {gt`and ${{ count: card.hiddenCount }} more`}
        </button>
      ) : null}
    </section>
  );
}

/** Screenshots a reply names by path, as thumbnails that open the image viewer. */
function ReplyImageStrip({ paths }: { readonly paths: ReadonlyArray<string> }) {
  const gt = useGT();
  const { threadRef, workspaceRoot, onImageExpand } = use(TimelineRowCtx);
  if (!threadRef) return null;
  const images = paths.flatMap((path) => {
    const image = resolveViewedImageAsset(path, { threadId: threadRef.threadId, workspaceRoot });
    return image ? [{ path, image }] : [];
  });
  if (images.length === 0) return null;
  const count = images.length;
  return (
    <section aria-label={gt`Screenshots`} data-reply-images="">
      <p className="mb-1.5 text-xs font-medium text-muted-foreground">
        {count === 1 ? gt`1 screenshot` : gt`${{ count }} screenshots`}
      </p>
      <div className="flex gap-2 overflow-x-auto pb-1" data-image-gallery>
        {images.map(({ path, image }) => (
          <div
            key={path}
            className="flex size-28 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-border/70 bg-muted [&_img]:size-full [&_img]:object-cover"
          >
            <ChatMarkdownAssetImage
              environmentId={threadRef.environmentId}
              resource={image.resource}
              alt={image.alt}
              srcFragment={image.srcFragment}
              workspaceRoot={workspaceRoot}
              maxHeightRem={7}
              onImageExpand={onImageExpand}
            />
          </div>
        ))}
      </div>
    </section>
  );
}

/**
 * Cards under a finished reply: its links (max 3), the screenshots it names, and, on the run's
 * last reply, the files its turn changed. Nothing shows while the reply streams.
 */
export function AssistantReplyCards({
  text,
  runId,
  lastOfRun,
}: {
  readonly text: string;
  readonly runId: RunId | null;
  readonly lastOfRun: boolean;
}) {
  const { threadRef } = use(TimelineRowCtx);
  const links = replyLinkCards(text);
  const images = replyImagePaths(text);
  const filesCard = lastOfRun && runId !== null && threadRef !== null;
  if (links.length === 0 && images.length === 0 && !filesCard) return null;
  return (
    <div className="mt-2 flex max-w-xl flex-col gap-1.5" data-reply-cards="">
      {links.map((card) => (
        <ReplyLinkCard key={card.url} card={card} />
      ))}
      {images.length > 0 ? <ReplyImageStrip paths={images} /> : null}
      {filesCard ? <ReplyFilesChangedCard threadRef={threadRef} runId={runId} /> : null}
    </div>
  );
}

/** The running task list as done of total with a bar; from the agent's own plan steps. */
export function RunTaskProgress({
  threadRef,
  runId,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly runId: RunId;
}) {
  const gt = useGT();
  const steps = useAtomValue(environmentThreadDetails.quietThreadAtom(threadRef), (thread) => {
    const latest = thread?.projection.plans.findLast(
      (plan) => plan.runId === runId && plan.kind === "todo_list" && plan.status !== "superseded",
    );
    return latest?.kind === "todo_list" ? latest.steps : null;
  });
  const progress = steps ? taskProgress(steps) : null;
  if (!progress) return null;
  const { done, total, current } = progress;
  return (
    <div
      className={cn(REPLY_CARD_CLASS, "mx-1 mt-1.5 max-w-xl px-3 py-2")}
      role="group"
      aria-label={gt`Tasks, ${{ done }} of ${{ total }} done`}
      data-run-task-progress=""
    >
      <div className="flex items-baseline gap-2 text-xs">
        <span className="min-w-0 flex-1 truncate font-medium text-foreground">
          {current ?? gt`All tasks done`}
        </span>
        <span className="shrink-0 tabular-nums text-muted-foreground">
          {gt`${{ done }} of ${{ total }}`}
        </span>
      </div>
      <div
        className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-muted"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={done}
      >
        <div
          className="h-full rounded-full bg-primary transition-[width] duration-300 motion-reduce:transition-none"
          style={{ width: `${(done / total) * 100}%` }}
        />
      </div>
    </div>
  );
}
