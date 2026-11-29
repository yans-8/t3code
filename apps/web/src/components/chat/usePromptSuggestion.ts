import type { EnvironmentId, OrchestrationV2Run, RunId } from "@t3tools/contracts";
import { useSyncExternalStore } from "react";

import type { Thread } from "../../types";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import { useServerConfigs } from "../../state/entities";
import { orchestrationEnvironment } from "../../state/orchestration";
import { useEnvironmentQuery } from "../../state/query";
import {
  dismissPromptSuggestion,
  isPromptSuggestionDismissed,
  offeredPromptSuggestion,
  promptSuggestionToAccept,
  readDismissedPromptSuggestions,
  subscribeDismissedPromptSuggestions,
} from "@t3tools/client-runtime/personal/prompt-suggestion";

export { promptSuggestionToAccept };

/**
 * The provider's predicted next prompt, while the run that produced it is the thread's latest
 * completed run and Escape has not dismissed it. `suggestion` is the ghost text, kept to devices
 * with a mouse or trackpad; `offered` also reaches touch screens when quick replies ask for it.
 */
export function usePromptSuggestion(
  environmentId: EnvironmentId,
  thread: Thread | undefined,
  runs: ReadonlyArray<OrchestrationV2Run>,
  withoutFinePointer: boolean,
): {
  readonly suggestion: string | null;
  readonly offered: { readonly text: string; readonly runId: RunId } | null;
  readonly dismiss: () => void;
} {
  // Older servers decode the missing setting as false, so true also proves the method exists.
  const enabled = useServerConfigs().get(environmentId)?.settings.promptSuggestionsEnabled === true;
  // Ghost text targets keyboard and mouse setups, so skip devices with no mouse or trackpad at all.
  const hasFinePointer = useMediaQuery("(any-pointer: fine)");
  const { data } = useEnvironmentQuery(
    // A local draft has no run, and so no suggestion, until its first send.
    enabled && (hasFinePointer || withoutFinePointer) && thread?.latestRun
      ? orchestrationEnvironment.v2.promptSuggestion({
          environmentId,
          input: { threadId: thread.id },
        })
      : null,
  );
  const dismissed = useSyncExternalStore(
    subscribeDismissedPromptSuggestions,
    readDismissedPromptSuggestions,
  );
  const offered = offeredPromptSuggestion(data, thread?.latestRun, runs);
  const visible =
    offered && !isPromptSuggestionDismissed(dismissed, environmentId, offered.runId)
      ? offered
      : null;
  return {
    suggestion: visible && hasFinePointer ? visible.text : null,
    offered: visible ? { text: visible.text, runId: visible.runId } : null,
    dismiss: () => {
      if (offered === null) return;
      dismissPromptSuggestion(environmentId, offered.runId);
    },
  };
}
