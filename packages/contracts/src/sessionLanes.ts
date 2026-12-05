/** Thread tags hold at most 64 characters, so the id that follows the prefix must fit the rest. */
const SESSION_TAG_PREFIX = "session:";

/** The tag that makes a thread a lane of the session whose coordinator is `coordinatorThreadId`. */
export function sessionThreadTag(coordinatorThreadId: string): string {
  return `${SESSION_TAG_PREFIX}${coordinatorThreadId}`;
}

/** Records that a thread has been opened as a Session mode coordinator. */
export const SESSION_COORDINATOR_TAG = "session-coordinator";
