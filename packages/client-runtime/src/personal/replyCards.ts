/**
 * Cards under a finished assistant reply beyond its link cards: the files its turn changed,
 * the screenshots it points at, and the agent's task progress while it runs. Pure; the apps
 * draw them from data they already hold (checkpoint summaries, plan steps, the reply text).
 */
import { wrapSpacedLocalPathDestinations } from "@t3tools/shared/markdownSpacedPaths";
import {
  repositoryFilePath,
  turnChanges,
  type TurnChangesSource,
} from "../state/threadRepositories.ts";

export interface ChangedFileRow {
  /** From the thread's folder, as the turn diff names it. */
  readonly path: string;
  /** The file name, shown first. */
  readonly name: string;
  /** The folder the file sits in, `""` at the top. */
  readonly folder: string;
  readonly additions: number;
  readonly deletions: number;
  /** Shares of the change bar, 0 to 1, against the most-changed file shown. */
  readonly additionShare: number;
  readonly deletionShare: number;
}

export interface ChangedFilesCard {
  readonly files: ReadonlyArray<ChangedFileRow>;
  /** Changed files not listed: past the limit, or past the prefix the checkpoint kept. */
  readonly hiddenCount: number;
  readonly totals: {
    readonly count: number;
    readonly additions: number;
    readonly deletions: number;
  };
}

/** Rows a files-changed card lists before "and N more". */
export const CHANGED_FILES_PER_CARD = 6;

function splitPath(path: string): { name: string; folder: string } {
  const at = path.lastIndexOf("/");
  return at < 0
    ? { name: path, folder: "" }
    : { name: path.slice(at + 1), folder: path.slice(0, at) };
}

/**
 * What a turn's files-changed card lists, most-changed first. Null when the turn changed
 * nothing, so a plain conversational reply gets no card.
 */
export function changedFilesCard(
  turn: TurnChangesSource,
  limit = CHANGED_FILES_PER_CARD,
): ChangedFilesCard | null {
  const { rootFiles, repositories, totals } = turnChanges(turn);
  const all = [
    ...rootFiles.map((file) => ({ ...file, path: file.path })),
    ...repositories.flatMap((repository) =>
      repository.files.map((file) => ({
        ...file,
        path: repositoryFilePath(repository.relativePath ?? repository.name, file.path),
      })),
    ),
  ];
  if (all.length === 0) return null;
  const shown = all
    // `map` makes a fresh array, so sorting it in place is safe (Hermes has no `toSorted`).
    .map((file, index) => ({ file, index }))
    .sort(
      (left, right) =>
        right.file.additions + right.file.deletions - (left.file.additions + left.file.deletions) ||
        left.index - right.index,
    )
    .slice(0, Math.max(0, limit))
    .map(({ file }) => file);
  const widest = Math.max(1, ...shown.map((file) => file.additions + file.deletions));
  const count = Math.max(totals.count, all.length);
  return {
    files: shown.map((file) => ({
      path: file.path,
      ...splitPath(file.path),
      additions: file.additions,
      deletions: file.deletions,
      additionShare: file.additions / widest,
      deletionShare: file.deletions / widest,
    })),
    hiddenCount: Math.max(0, count - shown.length),
    totals: {
      count,
      additions: Math.max(totals.additions, sum(all, "additions")),
      deletions: Math.max(totals.deletions, sum(all, "deletions")),
    },
  };
}

function sum(
  files: ReadonlyArray<{ readonly additions: number; readonly deletions: number }>,
  key: "additions" | "deletions",
): number {
  return files.reduce((total, file) => total + file[key], 0);
}

/** Thumbnails a reply's screenshot strip shows at most. */
export const REPLY_IMAGES_PER_STRIP = 8;

const IMAGE_FILE = /\.(?:png|jpe?g|gif|webp|heic|heif|avif|bmp|tiff?)$/iu;
const FENCE = /^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:\n {0,3}\1[`~]*[^\S\n]*(?:\n|$)|$)/gmu;
// A destination is `<…>`, which may hold spaces, or a run without spaces.
const EMBEDDED_IMAGE = /!\[[^\]]*\]\(\s*(<[^>\n]+>|[^)\s>]+)(?:\s+"[^"]*")?\s*\)/gu;
const LINK_TARGET = /(?<!!)\[[^\]]*\]\(\s*(<[^>\n]+>|[^)\s>]+)(?:\s+"[^"]*")?\s*\)/gu;
const CODE_SPAN = /`([^`\n]+)`/gu;
// A bare path: starts a word, runs without spaces, ends in an image extension.
const BARE_PATH =
  /(?<![\w/.(<`[\]-])((?:file:\/\/)?(?:\.{1,2}\/|\/)?[\w@.+-]+(?:\/[\w@.+-]+)*\.[a-z]{3,4})(?![\w/])/giu;

/** A local image file reference, without `file://`, a `:line` suffix or angle brackets; else null. */
function localImagePath(raw: string): string | null {
  const angled = /^<.*>$/su.test(raw.trim());
  let value = raw.trim().replace(/^<|>$/gu, "");
  if (/^[a-z][a-z0-9+.-]*:/iu.test(value) && !/^file:\/\//iu.test(value)) return null;
  value = value.replace(/^file:\/\//iu, "");
  try {
    value = decodeURI(value);
  } catch {
    // Keep the path as written.
  }
  value = value.replace(/:\d+(?::\d+)?$/u, "").replace(/[#?].*$/u, "");
  // Only a `<…>` destination can hold a path with spaces.
  if (value.startsWith("~") || (!angled && /\s/u.test(value)) || !IMAGE_FILE.test(value)) {
    return null;
  }
  // A bare name such as `logo.png` says nothing about where the file is.
  if (!value.includes("/")) return null;
  return value;
}

/**
 * Local images a reply names as paths (links, code spans, bare paths) rather than embeds,
 * in order, each once. Embedded images already render in the reply, so they are left out;
 * web URLs are not screenshots the agent captured.
 */
export function replyImagePaths(markdown: string, limit = REPLY_IMAGES_PER_STRIP): string[] {
  if (!/\.(?:png|jpe?g|gif|webp|heic|heif|avif|bmp|tiff?)\b/iu.test(markdown)) return [];
  // Spaced local paths read as `<…>` destinations, as the chat renders them.
  const prose = (wrapSpacedLocalPathDestinations(markdown)?.source ?? markdown).replace(
    FENCE,
    "\n",
  );
  const embedded = new Set<string>();
  for (const match of prose.matchAll(EMBEDDED_IMAGE)) {
    const path = localImagePath(match[1]!);
    if (path) embedded.add(path);
  }
  const found: Array<{ at: number; path: string }> = [];
  const take = (pattern: RegExp, text: string) => {
    for (const match of text.matchAll(pattern)) {
      const path = localImagePath(match[1]!);
      if (path) found.push({ at: match.index, path });
    }
  };
  take(LINK_TARGET, prose);
  take(CODE_SPAN, prose);
  // Bare paths only in plain text, so a link target or code span is not counted twice.
  const blanked = prose
    .replace(EMBEDDED_IMAGE, (match) => " ".repeat(match.length))
    .replace(LINK_TARGET, (match) => " ".repeat(match.length))
    .replace(CODE_SPAN, (match) => " ".repeat(match.length));
  take(BARE_PATH, blanked);
  const paths: string[] = [];
  for (const { path } of [...found].sort((left, right) => left.at - right.at)) {
    if (paths.length >= limit) break;
    if (embedded.has(path) || paths.includes(path)) continue;
    paths.push(path);
  }
  return paths;
}

export interface TaskProgress {
  readonly done: number;
  readonly total: number;
  /** The running step, else the next pending one; null once every step is done. */
  readonly current: string | null;
}

export {
  LINK_CARD_BRAND_COLORS,
  resolvePullRequestFacts,
  type PullRequestFactChecks,
  type PullRequestFactReview,
  type PullRequestFacts,
  type PullRequestFactState,
} from "./linkCards.ts";

/** Done of total for the agent's task list; null when the list is empty. */
export function taskProgress(
  steps: ReadonlyArray<{
    readonly text: string;
    readonly status: "pending" | "running" | "completed";
  }>,
): TaskProgress | null {
  if (steps.length === 0) return null;
  const current =
    steps.find((step) => step.status === "running") ??
    steps.find((step) => step.status === "pending");
  return {
    done: steps.filter((step) => step.status === "completed").length,
    total: steps.length,
    current: current?.text ?? null,
  };
}
