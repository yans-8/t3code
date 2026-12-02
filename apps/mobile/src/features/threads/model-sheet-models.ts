import type { ModelOption } from "../../lib/modelOptions";

/**
 * Each account's models keep one top-to-bottom order, so a pick is always in the same place.
 * A newer version takes its family's row.
 */
const FAMILIES: Record<string, { readonly pattern: RegExp; readonly order: readonly string[] }> = {
  claudeAgent: {
    pattern: /^claude-(?<family>fable|opus|sonnet|haiku)-(?<version>\d+(?:-\d+)*)$/,
    order: ["fable", "opus", "sonnet", "haiku"],
  },
  codex: {
    pattern: /^gpt-(?<version>\d+(?:\.\d+)*)-(?<family>astra|terra|sol|luna)$/,
    order: ["astra", "terra", "sol", "luna"],
  },
  // Gemini also lists orchestrators and Claude models; only its own three are offered.
  antigravity: {
    pattern: /^gemini-(?<version>\d+(?:\.\d+)*)-(?<family>carbon|neon|hydrogen)$/,
    order: ["carbon", "neon", "hydrogen"],
  },
};

const DRIVER_ORDER = ["claudeAgent", "codex", "antigravity"];

function compareVersions(left: string, right: string): number {
  const a = left.split(/[.-]/u).map(Number);
  const b = right.split(/[.-]/u).map(Number);
  for (let index = 0; index < Math.max(a.length, b.length); index++) {
    const difference = (a[index] ?? 0) - (b[index] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

/** The rows an account's tab lists. The model in use is always listed, at the end if need be. */
export function modelSheetRows(
  models: ReadonlyArray<ModelOption>,
  isApplied: (model: ModelOption) => boolean,
): ReadonlyArray<ModelOption> {
  const offered = models.filter((model) => !model.isHidden && !model.isLegacy);
  const families = FAMILIES[models[0]?.providerDriver ?? ""];
  let rows = offered;
  if (families) {
    const latest = new Map<string, { version: string; model: ModelOption }>();
    for (const model of offered) {
      const match = families.pattern.exec(model.selection.model)?.groups;
      if (!match?.family || !match.version) continue;
      const current = latest.get(match.family);
      if (!current || compareVersions(match.version, current.version) > 0) {
        latest.set(match.family, { version: match.version, model });
      }
    }
    const ordered = families.order.flatMap((family) => latest.get(family)?.model ?? []);
    // An account serving other model names keeps its own list rather than an empty tab.
    if (ordered.length > 0) rows = ordered;
  }
  const applied = models.find(isApplied);
  return applied && !rows.includes(applied) ? [...rows, applied] : rows;
}

/** Claude, then the Codex accounts by name, then Gemini, then anything else. */
export function modelSheetAccounts<
  Group extends { readonly providerLabel: string; readonly models: ReadonlyArray<ModelOption> },
>(groups: ReadonlyArray<Group>): ReadonlyArray<Group> {
  const rank = (group: Group) => {
    const index = DRIVER_ORDER.indexOf(group.models[0]?.providerDriver ?? "");
    return index < 0 ? DRIVER_ORDER.length : index;
  };
  return [...groups].sort(
    (a, b) => rank(a) - rank(b) || a.providerLabel.localeCompare(b.providerLabel),
  );
}

/** "Sonam's Codex" reads as "Sonam" on a tab. */
export function modelSheetAccountName(providerLabel: string): string {
  return providerLabel.replace(/['’]s Codex$/u, "");
}

/** "Claude Opus 5.5" reads as "Opus 5.5": the account tab already names the provider. */
export function modelSheetLabel(option: ModelOption): string {
  const families = FAMILIES[option.providerDriver];
  const match = families?.pattern.exec(option.selection.model)?.groups;
  if (!match?.family || !match.version) return option.label;
  const family = match.family.charAt(0).toUpperCase() + match.family.slice(1);
  return `${family} ${match.version.replace(/-/gu, ".")}`;
}
