import { useAtomValue } from "@effect/atom-react";
import { useLocation, useRouter } from "@tanstack/react-router";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { MousePointer2Icon, Volume2Icon } from "lucide-react";

import { cn } from "~/lib/utils";
import { buildThreadRouteParams } from "../../threadRoutes";
import { useHasPlayingReadingThread, usePlayingThread } from "../../speech/readingPlaybackStore";
import { useHasPlayingMediaThread, usePlayingMediaThreads } from "../../speech/threadMediaPlayback";
import { useQuietThreadShells } from "../../state/entities";
import { SidebarHeaderIconButton } from "./SidebarThreadHeader";
import { computerUseThreadKeysAtom } from "../../state/computerUseActivity";

const activities = ["computer", "audio"] as const;
type ThreadActivity = (typeof activities)[number];
type ActivityThread = Pick<EnvironmentThreadShell, "environmentId" | "id">;

function ActivityIcon({ activity }: { activity: ThreadActivity }) {
  const Icon = activity === "computer" ? MousePointer2Icon : Volume2Icon;
  return (
    <Icon
      aria-hidden
      className={cn(
        "size-3.5 shrink-0 drop-shadow-sm",
        activity === "computer"
          ? "text-info drop-shadow-info/70"
          : "text-success drop-shadow-success/70",
      )}
    />
  );
}

export function ThreadActivityIndicators({
  thread,
  hiddenThreads,
}: {
  thread?: ActivityThread;
  hiddenThreads?: readonly ActivityThread[] | undefined;
}) {
  const gt = useGT();
  const computerThreadKeys = useAtomValue(computerUseThreadKeysAtom);
  const usesComputer = (candidate: ActivityThread) =>
    computerThreadKeys.has(scopedThreadKey(scopeThreadRef(candidate.environmentId, candidate.id)));
  const matches = (ref: ScopedThreadRef) => {
    const isOwner = (candidate: ActivityThread) =>
      ref.environmentId === candidate.environmentId && ref.threadId === candidate.id;
    return (thread !== undefined && isOwner(thread)) || (hiddenThreads?.some(isOwner) ?? false);
  };
  const reading = useHasPlayingReadingThread(matches);
  const media = useHasPlayingMediaThread(matches);
  const audio = reading || media;
  const computer =
    (thread !== undefined && usesComputer(thread)) || hiddenThreads?.some(usesComputer);
  if (!computer && !audio) return null;
  return (
    <span className="inline-flex shrink-0 items-center gap-1">
      {computer ? (
        <span role="img" aria-label={gt("Computer Use active")}>
          <ActivityIcon activity="computer" />
        </span>
      ) : null}
      {audio ? (
        <span role="img" aria-label={gt("Audio playing")}>
          <ActivityIcon activity="audio" />
        </span>
      ) : null}
    </span>
  );
}

type Target = { ref: ScopedThreadRef; title?: string };

export function ThreadActivityShortcuts() {
  const gt = useGT();
  const router = useRouter();
  const path = useLocation({ select: (location) => location.pathname });
  const threads = useQuietThreadShells();
  const computerThreadKeys = useAtomValue(computerUseThreadKeysAtom);
  const playing = usePlayingThread();
  const media = usePlayingMediaThreads();
  const audioRefs = new Map([...media.values()].map((ref) => [scopedThreadKey(ref), ref]));
  if (playing) audioRefs.set(scopedThreadKey(playing), playing);
  const targets: Record<ThreadActivity, Target[]> = { computer: [], audio: [] };
  for (const thread of threads) {
    if (computerThreadKeys.size === 0 && audioRefs.size === 0) break;
    const ref = scopeThreadRef(thread.environmentId, thread.id);
    const key = scopedThreadKey(ref);
    if (computerThreadKeys.has(key)) {
      targets.computer.push({ ref, title: thread.title });
    }
    if (audioRefs.delete(key)) {
      targets.audio.push({ ref, title: thread.title });
    }
  }
  for (const ref of audioRefs.values()) targets.audio.push({ ref });

  return activities.map((activity) => {
    const candidates = targets[activity];
    if (candidates.length === 0) return null;
    const location = (ref: ScopedThreadRef) => ({
      to: "/$environmentId/$threadId" as const,
      params: buildThreadRouteParams(ref),
    });
    const currentIndex = candidates.findIndex(
      ({ ref }) => router.buildLocation(location(ref)).pathname === path,
    );
    const next = candidates[(currentIndex + 1) % candidates.length]!;
    const label = activity === "computer" ? gt("Computer Use active") : gt("Audio playing");
    const destination = next.title
      ? gt("{activity} · Open {thread}", { activity: label, thread: next.title })
      : gt("{activity} · Open thread", { activity: label });
    return (
      <SidebarHeaderIconButton
        key={activity}
        label={destination}
        className="pointer-events-auto"
        onClick={() => void router.navigate(location(next.ref))}
      >
        <span className="inline-flex">
          <ActivityIcon activity={activity} />
        </span>
      </SidebarHeaderIconButton>
    );
  });
}
