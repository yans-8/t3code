function dataFromNotificationResponse(response: unknown): Record<string, unknown> | null {
  if (typeof response !== "object" || response === null) {
    return null;
  }
  const notification = (response as { readonly notification?: unknown }).notification;
  if (typeof notification !== "object" || notification === null) {
    return null;
  }
  const request = (notification as { readonly request?: unknown }).request;
  if (typeof request !== "object" || request === null) {
    return null;
  }
  const content = (request as { readonly content?: unknown }).content;
  if (typeof content !== "object" || content === null) {
    return null;
  }
  const data = (content as { readonly data?: unknown }).data;
  return typeof data === "object" && data !== null ? (data as Record<string, unknown>) : null;
}

function identifierFromNotificationResponse(response: unknown): string | null {
  if (typeof response !== "object" || response === null) {
    return null;
  }
  const notification = (response as { readonly notification?: unknown }).notification;
  if (typeof notification !== "object" || notification === null) {
    return null;
  }
  const request = (notification as { readonly request?: unknown }).request;
  if (typeof request !== "object" || request === null) {
    return null;
  }
  const identifier = (request as { readonly identifier?: unknown }).identifier;
  return typeof identifier === "string" ? identifier : null;
}

function encodeThreadDeepLink(input: {
  readonly environmentId: string;
  readonly threadId: string;
}): string | null {
  if (input.environmentId.length === 0 || input.threadId.length === 0) {
    return null;
  }
  try {
    return `/threads/${encodeURIComponent(input.environmentId)}/${encodeURIComponent(input.threadId)}`;
  } catch {
    return null;
  }
}

function normalizeThreadDeepLink(value: string): string | null {
  if (
    value.trim() !== value ||
    value.startsWith("//") ||
    value.includes("?") ||
    value.includes("#")
  ) {
    return null;
  }

  const parts = value.split("/");
  const exact =
    parts.length === 7 &&
    parts[4] === "activity" &&
    (parts[5] === "run" || parts[5] === "request") &&
    Boolean(parts[6]);
  if ((!exact && parts.length !== 4) || parts[0] !== "" || parts[1] !== "threads") {
    return null;
  }

  try {
    const path = encodeThreadDeepLink({
      environmentId: decodeURIComponent(parts[2] ?? ""),
      threadId: decodeURIComponent(parts[3] ?? ""),
    });
    return path && exact
      ? path + "/activity/" + parts[5] + "/" + encodeURIComponent(decodeURIComponent(parts[6]!))
      : path;
  } catch {
    return null;
  }
}

export function threadDeepLinkOnScreen(pathname: string): string | null {
  const match = /^\/threads\/([^/]+)\/([^/]+)(?:\/|$)/.exec(pathname);
  if (!match?.[1] || !match[2]) {
    return null;
  }
  return `/threads/${match[1]}/${match[2]}`;
}

export function extractAgentNotificationDeepLink(response: unknown): string | null {
  const data = dataFromNotificationResponse(response);
  const deepLink = data?.deepLink;
  if (typeof deepLink === "string") {
    const normalizedDeepLink = normalizeThreadDeepLink(deepLink);
    if (normalizedDeepLink) {
      return normalizedDeepLink;
    }
  }

  const environmentId = data?.environmentId;
  const threadId = data?.threadId;
  if (typeof environmentId === "string" && typeof threadId === "string") {
    return encodeThreadDeepLink({ environmentId, threadId });
  }
  return null;
}

export function routeAgentNotificationResponseOnce(input: {
  readonly handledResponseIds: Set<string>;
  readonly response: unknown;
  readonly navigate: (deepLink: string) => void;
}): void {
  const responseId = identifierFromNotificationResponse(input.response);
  if (responseId && input.handledResponseIds.has(responseId)) {
    return;
  }
  const deepLink = extractAgentNotificationDeepLink(input.response);
  if (deepLink) {
    // Older hosts name only a thread. The delivery time and notification category
    // let the phone resolve an unambiguous historical source, never a newer request.
    const notification = (
      input.response as {
        notification?: {
          date?: number;
          request?: { content?: { body?: string } };
        };
      }
    )?.notification;
    const text = notification?.request?.content?.body;
    // Expo's iOS record carries fractional seconds; Android uses milliseconds.
    const rawDate = notification?.date;
    const at =
      typeof rawDate === "number" ? Math.floor(rawDate < 1e11 ? rawDate * 1000 : rawDate) : null;
    const category = typeof text === "string" && /^(Done|Approval|Input): /.exec(text)?.[1];
    input.navigate(
      !deepLink.includes("/activity/") && category && at && Number.isSafeInteger(at) && at > 0
        ? deepLink + "/activity/legacy-" + category.toLowerCase() + "/" + at
        : deepLink,
    );
  }
  if (responseId) {
    input.handledResponseIds.add(responseId);
  }
}
