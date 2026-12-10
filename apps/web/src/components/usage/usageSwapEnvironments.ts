import type { EnvironmentId } from "@t3tools/contracts";
import { SONAM_CODEX_ACCOUNT } from "@t3tools/shared/usageLimits";

/**
 * Environments whose server has Sonam's Codex account, each with the label its swap button shows.
 * With one environment the label is null so the button keeps the plain text, as on mobile.
 */
export function swapAccountEnvironments(
  presentations: ReadonlyMap<
    EnvironmentId,
    {
      readonly entry: { readonly target: { readonly label: string } };
      readonly serverConfig?:
        | { readonly providers: ReadonlyArray<{ readonly instanceId: string }> }
        | null
        | undefined;
    }
  >,
): ReadonlyArray<{ readonly environmentId: EnvironmentId; readonly label: string | null }> {
  const qualifying = [...presentations].filter(([, presentation]) =>
    presentation.serverConfig?.providers.some(
      ({ instanceId }) => instanceId === SONAM_CODEX_ACCOUNT,
    ),
  );
  return qualifying.map(([environmentId, presentation]) => ({
    environmentId,
    label: qualifying.length > 1 ? presentation.entry.target.label : null,
  }));
}
