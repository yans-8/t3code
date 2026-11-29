import type { ModelSelection } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import { getTriggerDisplayModelName } from "./components/chat/providerIconUtils";
import type { ProviderInstanceEntry } from "./providerInstances";

export interface CompareTarget {
  readonly selection: ModelSelection;
  /** A preset's name, or the model's display name. */
  readonly label: string;
}

/** The composer's compare choice: armed for the next send, or being picked in the model picker. */
export interface ComposerCompareState {
  readonly picking: boolean;
  readonly target: CompareTarget | null;
}

export const IDLE_COMPOSER_COMPARE: ComposerCompareState = { picking: false, target: null };

/** Kept per route so the choice survives the composer remounting while the user navigates. */
export const composerCompareAtom = Atom.family((_routeKey: string) =>
  Atom.make<ComposerCompareState>(IDLE_COMPOSER_COMPARE).pipe(Atom.keepAlive),
);

export function startComparePick(state: ComposerCompareState): ComposerCompareState {
  return state.picking ? state : { ...state, picking: true };
}

export function cancelComparePick(state: ComposerCompareState): ComposerCompareState {
  return state.picking ? { ...state, picking: false } : state;
}

export function chooseCompareTarget(
  _state: ComposerCompareState,
  target: CompareTarget,
): ComposerCompareState {
  return { picking: false, target };
}

export function compareModelLabel(
  selection: ModelSelection,
  entries: ReadonlyArray<ProviderInstanceEntry>,
): string {
  const entry = entries.find((candidate) => candidate.instanceId === selection.instanceId);
  const model = entry?.models.find((candidate) => candidate.slug === selection.model);
  return model && entry ? getTriggerDisplayModelName(model, entry.driverKind) : selection.model;
}
