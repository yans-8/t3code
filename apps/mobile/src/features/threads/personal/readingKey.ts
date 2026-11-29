/** The read-aloud key of a message: its thread, so the thread's Stop finds it, then the message. */
export const readingKeyFor = (threadKey: string, messageId: string) => `${threadKey}:${messageId}`;
