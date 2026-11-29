import type { OrchestrationV2Run, OrchestrationV2RuntimeRequest } from "@t3tools/contracts";

const STATUS_QUESTIONS = [
  /^(?:any|quick) (?:progress|updates?|status(?: updates?)?)$/,
  /^(?:status|progress)(?: (?:check|update))?$/,
  /^(?:what(?:'s| is) (?:the |your )?(?:current )?status|how(?:'s| is) (?:it|this|the task|the work) going)(?: (?:right )?now)?$/,
  /^(?:where (?:are we|are you) (?:at |up to )?on (?:it|this|the task))(?: (?:right )?now)?$/,
  /^(?:(?:are you|you(?:'re| are)) (?:still )?(?:working|running)(?: on (?:this|it|the task))?(?: now)?(?: right)?)$/,
  /^(?:is (?:it|this|the task|the build) still running|still (?:working|running))$/,
  /^(?:(?:are you|you(?:'re| are)) (?:not )?(?:being |still )?(?:blocked|stuck)|anything blocking you|are there any blockers)$/,
  /^(?:what are you working on(?: (?:right )?now)?|what(?:'s| is) taking so long)$/,
];

export function isLiveRunStatusQuestion(text: string): boolean {
  const phrases = text
    .toLowerCase()
    .replaceAll("’", "'")
    .replace(/,\s*right\b/g, " right")
    .split(/[?!.\n]+/)
    .map((phrase) => phrase.trim().replace(/\s+/g, " "))
    .filter(Boolean);
  return (
    phrases.length > 0 &&
    phrases.every((phrase) => STATUS_QUESTIONS.some((pattern) => pattern.test(phrase)))
  );
}

export function liveRunStatusReply(
  run: Pick<OrchestrationV2Run, "status">,
  pending: Pick<OrchestrationV2RuntimeRequest, "kind"> | undefined,
  stopping: boolean,
): string {
  if (stopping) return "T3 status · The task is stopping.";
  if (pending) {
    if (pending.kind === "user_input" || pending.kind === "mcp-elicitation") {
      return "T3 status · The task is waiting for your answer.";
    }
    if (pending.kind === "auth_refresh") return "T3 status · The task is waiting for sign-in.";
    return "T3 status · The task is waiting for your approval.";
  }
  if (run.status === "preparing") return "T3 status · The task is preparing its workspace.";
  if (run.status === "starting") return "T3 status · The task is starting.";
  if (run.status === "waiting") return "T3 status · The task is waiting to resume.";
  return "T3 status · The task is still running. T3 has no question or approval pending for you.";
}
