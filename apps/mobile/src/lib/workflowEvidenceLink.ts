/** A native route can name a step even when another run uses the same step name. */
export function workflowEvidenceHref(environmentId: string, runId: string, step: string) {
  return `t3code://workflows/${encodeURIComponent(environmentId)}/${encodeURIComponent(runId)}/steps/${encodeURIComponent(step)}`;
}

export function readWorkflowEvidenceHref(href: string) {
  if (!href.startsWith("t3code://workflows/")) return null;
  const path = href.slice("t3code://workflows/".length).split("/");
  if (path.length !== 2 && (path.length !== 4 || path[2] !== "steps")) return null;
  try {
    const [environmentId, runId, , step] = path.map(decodeURIComponent);
    if (!environmentId?.trim() || !runId?.trim() || (step !== undefined && !step.trim()))
      return null;
    return { environmentId, runId, step };
  } catch {
    return null;
  }
}
