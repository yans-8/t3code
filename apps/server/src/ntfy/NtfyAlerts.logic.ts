import type { RelayAgentActivityState } from "@t3tools/contracts/relay";
import { MIN_NTFY_TOPIC_LENGTH, type ServerSettings } from "@t3tools/contracts/settings";

export type NtfyAlertSettings = Pick<
  ServerSettings,
  | "ntfyEnabled"
  | "ntfyTopic"
  | "ntfyServerUrl"
  | "ntfyNeedsYou"
  | "ntfyFinished"
  | "ntfyGenericText"
>;

export type NtfyAlertKind = "needs_you" | "finished";

/** The T3 Yan iPhone app's URL scheme (apps/mobile app.config, production variant). */
const T3_APP_URL_SCHEME = "t3code";

const TITLE_MAX_LENGTH = 120;
// ntfy topics are 1 to 64 of these characters.
const NTFY_TOPIC_PATTERN = /^[A-Za-z0-9_-]{1,64}$/u;

/** The JSON ntfy accepts at its root URL: https://docs.ntfy.sh/publish/#publish-as-json */
export interface NtfyMessage {
  readonly topic: string;
  readonly title: string;
  readonly message: string;
  readonly click?: string;
  readonly priority: number;
  readonly tags: ReadonlyArray<string>;
}

export interface NtfyRequest {
  readonly url: string;
  readonly body: NtfyMessage;
}

function ntfyAlertKind(phase: RelayAgentActivityState["phase"]): NtfyAlertKind | null {
  switch (phase) {
    case "waiting_for_approval":
    case "waiting_for_input":
      return "needs_you";
    case "completed":
      return "finished";
    default:
      return null;
  }
}

/** Why the saved destination cannot be used, or null when it can. */
export function ntfyDestinationProblem(
  settings: Pick<NtfyAlertSettings, "ntfyTopic" | "ntfyServerUrl">,
): string | null {
  const topic = settings.ntfyTopic.trim();
  if (topic.length === 0) return "No ntfy topic is set.";
  if (!NTFY_TOPIC_PATTERN.test(topic)) {
    return "The ntfy topic may use only letters, digits, - and _, up to 64 characters.";
  }
  if (topic.length < MIN_NTFY_TOPIC_LENGTH) {
    return `The ntfy topic must be at least ${MIN_NTFY_TOPIC_LENGTH} characters so it cannot be guessed.`;
  }
  let url: URL;
  try {
    url = new URL(settings.ntfyServerUrl.trim());
  } catch {
    return "The ntfy server URL is not a valid URL.";
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return "The ntfy server URL must start with https://.";
  }
  return null;
}

/** ntfy takes JSON at the server's root, or under the path a self-hosted server is mounted at. */
function ntfyPublishUrl(serverUrl: string): string {
  return serverUrl.trim().replace(/\/+$/u, "") + "/";
}

/**
 * The run or request the alert is about, so repeats of one wait or one finished run (a rename,
 * a relink, a retried publish) alert once. The relay puts it on the deep link.
 */
export function ntfyAlertKey(state: RelayAgentActivityState, kind: NtfyAlertKind): string {
  const target = /\/activity\/(run|request)\/([^/]+)$/u.exec(state.deepLink);
  return target
    ? `${kind}:${state.threadId}:${target[1]}:${target[2]}`
    : `${kind}:${state.threadId}:${state.updatedAt}`;
}

/** Open the full conversation rather than the notification review screen. */
function ntfyClickUrl(state: RelayAgentActivityState): string {
  return `${T3_APP_URL_SCHEME}://threads/${encodeURIComponent(state.environmentId)}/${encodeURIComponent(state.threadId)}`;
}

function clip(text: string): string {
  const trimmed = text.replace(/\s+/gu, " ").trim();
  return trimmed.length > TITLE_MAX_LENGTH
    ? trimmed.slice(0, TITLE_MAX_LENGTH - 1).trimEnd() + "…"
    : trimmed;
}

/**
 * The alert for an awareness state, or null when this kind of alert is off or the settings cannot
 * send. Carries only the thread title and the reason, never message content; generic text drops
 * the title too.
 */
export function buildNtfyAlert(
  state: RelayAgentActivityState,
  settings: NtfyAlertSettings,
): (NtfyRequest & { readonly kind: NtfyAlertKind }) | null {
  if (!settings.ntfyEnabled || ntfyDestinationProblem(settings) !== null) return null;
  const kind = ntfyAlertKind(state.phase);
  if (kind === null) return null;
  if (kind === "needs_you" ? !settings.ntfyNeedsYou : !settings.ntfyFinished) return null;
  const reason = kind === "needs_you" ? "Needs you" : "Finished";
  const generic = kind === "needs_you" ? "A thread needs you" : "A thread finished";
  return {
    kind,
    url: ntfyPublishUrl(settings.ntfyServerUrl),
    body: {
      topic: settings.ntfyTopic.trim(),
      title: settings.ntfyGenericText ? "T3 Yan" : clip(state.threadTitle) || "Thread",
      message: settings.ntfyGenericText ? generic : reason,
      click: ntfyClickUrl(state),
      priority: kind === "needs_you" ? 4 : 3,
      tags: [kind === "needs_you" ? "bell" : "white_check_mark"],
    },
  };
}

export function buildNtfyTestAlert(settings: NtfyAlertSettings): NtfyRequest {
  return {
    url: ntfyPublishUrl(settings.ntfyServerUrl),
    body: {
      topic: settings.ntfyTopic.trim(),
      title: "T3 Yan",
      message: "Test alert. Threads that need you or finish will show up like this.",
      priority: 3,
      tags: ["test_tube"],
    },
  };
}

/** Remembers the most recent alert keys so each run or request alerts once. */
export class NtfyDedupe {
  private readonly seen = new Set<string>();
  private readonly capacity: number;

  constructor(capacity = 512) {
    this.capacity = capacity;
  }

  /** True the first time a key is seen. */
  admit(key: string): boolean {
    if (this.seen.has(key)) return false;
    this.seen.add(key);
    if (this.seen.size > this.capacity) {
      const oldest = this.seen.values().next();
      if (!oldest.done) this.seen.delete(oldest.value);
    }
    return true;
  }
}
