import type { ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useRef, useState } from "react";

import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";

import { appAtomRegistry } from "../../rpc/atomRegistry";
import { readEnvironment } from "../../state/environments";
import { serverEnvironment } from "../../state/server";
import { threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";

/** Resting the pointer this long asks for a title; passing over the button asks for nothing. */
const TITLE_SUGGESTION_DWELL_MS = 300;
const CACHE_LIMIT = 100;

type Suggestion =
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly title: string }
  | { readonly status: "unchanged" }
  | { readonly status: "failed" };

interface Entry {
  readonly settled: Promise<Suggestion>;
  current: Suggestion;
}

// One model call per thread state: hovering again, or a remounted row, reads the same answer.
const cache = new Map<string, Entry>();

function request(key: string, threadRef: ScopedThreadRef): Entry {
  const cached = cache.get(key);
  if (cached) return cached;
  const entry: Entry = {
    current: { status: "loading" },
    settled: runAtomCommand(
      appAtomRegistry,
      serverEnvironment.suggestThreadTitle,
      { environmentId: threadRef.environmentId, input: { threadId: threadRef.threadId } },
      { reportFailure: false },
    ).then((result): Suggestion => {
      if (result._tag !== "Success") {
        // The next hover tries again.
        cache.delete(key);
        return { status: "failed" };
      }
      const { title } = result.value;
      return title === null ? { status: "unchanged" } : { status: "ready", title };
    }),
  };
  void entry.settled.then((suggestion) => {
    entry.current = suggestion;
  });
  cache.set(key, entry);
  if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value!);
  return entry;
}

/**
 * Previews the title a regeneration would pick: resting on the button asks for it, the tooltip
 * shows it, and a click swaps it in. Servers without suggestions keep click-to-regenerate.
 */
export function useTitleSuggestion(input: {
  readonly threadRef: ScopedThreadRef;
  readonly threadKey: string;
  readonly title: string;
  readonly latestUserMessageAt: string | null | undefined;
  readonly enabled: boolean;
  readonly regenerate: (threadRef: ScopedThreadRef) => void;
}) {
  const gt = useGT();
  const key = `${input.threadKey}\n${input.title}\n${input.latestUserMessageAt ?? ""}`;
  const [shown, setShown] = useState<{ key: string; suggestion: Suggestion } | null>(null);
  const [applyingKey, setApplyingKey] = useState<string | null>(null);
  const dwell = useRef<ReturnType<typeof setTimeout> | null>(null);
  const updateThreadMetadata = useOrchestrationCommand(threadEnvironment.updateMetadata);

  const cancel = () => {
    if (dwell.current !== null) clearTimeout(dwell.current);
    dwell.current = null;
  };
  const supported = () =>
    input.enabled &&
    readEnvironment(input.threadRef.environmentId)?.serverConfig?.environment.capabilities
      .titleSuggestion === true;

  const preview = (trigger: Element) => {
    cancel();
    if (!supported()) return;
    dwell.current = setTimeout(() => {
      // A row removed under the pointer fires no pointerleave.
      if (!trigger.isConnected) return;
      const entry = request(key, input.threadRef);
      setShown({ key, suggestion: entry.current });
      void entry.settled.then((suggestion) => setShown({ key, suggestion }));
    }, TITLE_SUGGESTION_DWELL_MS);
  };

  const apply = () => {
    cancel();
    const entry = cache.get(key);
    if (!entry || !supported()) {
      input.regenerate(input.threadRef);
      return;
    }
    setApplyingKey(key);
    void entry.settled.then(async (suggestion) => {
      if (suggestion.status === "ready") {
        await updateThreadMetadata({
          environmentId: input.threadRef.environmentId,
          input: {
            threadId: input.threadRef.threadId,
            title: suggestion.title,
            titleGenerated: true,
          },
        });
      } else {
        input.regenerate(input.threadRef);
      }
      cache.delete(key);
      setApplyingKey(null);
    });
  };

  const suggestion = shown?.key === key ? shown.suggestion : null;
  const label =
    suggestion === null
      ? null
      : suggestion.status === "ready"
        ? gt("Rename to: {title}", { title: suggestion.title })
        : suggestion.status === "loading"
          ? gt("Writing a new title…")
          : suggestion.status === "unchanged"
            ? gt("The current title still fits")
            : gt("Couldn't preview a title. Click to regenerate.");

  return { label, isApplying: applyingKey === key, preview, cancel, apply };
}
