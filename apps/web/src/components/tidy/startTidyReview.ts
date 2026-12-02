import type { Playbook } from "@t3tools/contracts";

import { useRunPlaybook } from "../../hooks/useRunPlaybook";

/**
 * Tidy is a review turn, not a client heuristic: the agent reads every open thread with the
 * calendar, Atlas and project notes (the `tidy-threads` skill), proposes folders, archives,
 * snoozes and renames, and applies them only after the user approves in the thread.
 */
const TIDY_REVIEW: Playbook = {
  id: "tidy-threads-review",
  name: "Tidy threads",
  message:
    // oxlint-disable-next-line t3code/no-untranslated-copy -- an instruction to the agent, not interface copy
    "Tidy my threads. Use the tidy-threads skill: review every open thread against my calendar, Atlas and project notes, show the proposed folders, archives, snoozes, renames and Atlas check-offs, and apply them only after I approve.",
  send: true,
};

export function useStartTidyReview() {
  const runPlaybook = useRunPlaybook();
  return () => runPlaybook(TIDY_REVIEW);
}
