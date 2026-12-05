import * as Schema from "effect/Schema";

/** What the ntfy server said to a test alert. */
export const NtfySendTestResult = Schema.Struct({
  sent: Schema.Boolean,
  /** The ntfy server's HTTP status, or null when no response came back. */
  status: Schema.NullOr(Schema.Number),
  /** Why nothing was sent or the server refused it, or null when it was sent. */
  detail: Schema.NullOr(Schema.String),
});
export type NtfySendTestResult = typeof NtfySendTestResult.Type;
