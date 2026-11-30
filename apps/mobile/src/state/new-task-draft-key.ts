const NEW_TASK_DRAFT_PREFIX = "new-task:";
const RECOVERED_REPLY_PREFIX = `${NEW_TASK_DRAFT_PREFIX}recovered-reply-`;

export function newTaskDraftKey(draftId: string): string {
  return `${NEW_TASK_DRAFT_PREFIX}${draftId}`;
}

export function isNewTaskDraftKey(draftKey: string): boolean {
  return draftKey.startsWith(NEW_TASK_DRAFT_PREFIX);
}

export function restoredNewTaskDraftKey(messageId: string): string {
  return newTaskDraftKey(`restored-${messageId}`);
}

export function recoveredReplyDraftKey(messageId: string): string {
  return `${RECOVERED_REPLY_PREFIX}${messageId}`;
}

export function isRecoveredReplyDraftKey(draftKey: string): boolean {
  return draftKey.startsWith(RECOVERED_REPLY_PREFIX);
}

export function parseLegacyNewTaskDraftKey(
  draftKey: string,
): { readonly environmentId: string; readonly projectId: string } | null {
  if (!isNewTaskDraftKey(draftKey)) {
    return null;
  }
  const scope = draftKey.slice(NEW_TASK_DRAFT_PREFIX.length);
  const separator = scope.lastIndexOf(":");
  if (separator <= 0 || separator === scope.length - 1) {
    return null;
  }
  return { environmentId: scope.slice(0, separator), projectId: scope.slice(separator + 1) };
}
