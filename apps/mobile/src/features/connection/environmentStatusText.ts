import {
  connectionErrorText,
  connectionStatusText,
  type EnvironmentConnectionPresentation,
} from "@t3tools/client-runtime/connection";
import type { MarkedText } from "@t3tools/client-runtime/errors";

import { m, type MessageResolver } from "../../i18n/messages";

/** Connection error text from runtime state, in the current language when the error is marked. */
export function runtimeConnectionErrorText(
  state: { readonly connectionError: string | null; readonly i18nConnectionError?: MarkedText },
  resolve: MessageResolver = m,
): string | null {
  return connectionErrorText(
    {
      error: state.connectionError,
      ...(state.i18nConnectionError === undefined ? {} : { i18nError: state.i18nConnectionError }),
    },
    resolve,
  );
}

export function environmentStatusText(
  connection: EnvironmentConnectionPresentation,
  resolve: MessageResolver = m,
): string {
  const error = connectionErrorText(connection, resolve);
  return connection.phase === "unsupported" && error !== null
    ? error
    : connectionStatusText(connection, resolve);
}

interface NamedHost {
  readonly environmentId: string;
  readonly environmentLabel: string;
  readonly isRelayManaged: boolean;
  readonly displayUrl: string;
}

/** Preserve familiar names, adding a saved endpoint only when names collide. */
export function distinguishHost(host: NamedHost, environments: ReadonlyArray<NamedHost>): string {
  const matches = environments.filter((other) => other.environmentLabel === host.environmentLabel);
  if (matches.length < 2) return host.environmentLabel;
  const endpoint = host.isRelayManaged ? "" : host.displayUrl.trim();
  if (
    endpoint &&
    matches.every(
      (other) =>
        other.environmentId === host.environmentId ||
        other.isRelayManaged ||
        other.displayUrl.trim() !== endpoint,
    )
  )
    return `${host.environmentLabel} · ${endpoint}`;
  return `${host.environmentLabel} (${matches.findIndex((other) => other.environmentId === host.environmentId) + 1}/${matches.length})`;
}

/** Combines the row action with connection state and actionable reasons for screen readers. */
export function formatEnvironmentRowAccessibilityLabel(input: {
  readonly toggleLabel: string;
  readonly diagnosisHeadline?: string | null;
  readonly retryLabel?: string | null;
  readonly statusLabel?: string | null;
  readonly freezeTitle?: string | null;
}): string {
  const parts = [input.toggleLabel];
  if (input.diagnosisHeadline) {
    parts.push(input.diagnosisHeadline);
    if (input.retryLabel) parts.push(input.retryLabel);
  } else if (input.statusLabel) {
    parts.push(input.statusLabel);
  }
  if (input.freezeTitle) {
    parts.push(input.freezeTitle);
  }
  return parts.join(", ");
}
