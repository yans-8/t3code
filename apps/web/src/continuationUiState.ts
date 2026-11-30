import { Atom } from "effect/reactivity";

import { appAtomRegistry } from "./rpc/atomRegistry";

const savingKeysAtom = Atom.make<ReadonlySet<string>>(new Set<string>()).pipe(Atom.keepAlive);

export const continuationSavingAtom = Atom.family((key: string) =>
  Atom.make((get) => get(savingKeysAtom).has(key)),
);

export function setContinuationSaving(key: string, saving: boolean): void {
  appAtomRegistry.update(savingKeysAtom, (current) => {
    const next = new Set(current);
    if (saving) next.add(key);
    else next.delete(key);
    return next;
  });
}

// Focus follows navigation even when the context request finishes before the editor mounts.
let pendingComposerFocusKey: string | null = null;

export function requestContinuationComposerFocus(key: string): void {
  pendingComposerFocusKey = key;
}

export function hasContinuationComposerFocus(key: string): boolean {
  return pendingComposerFocusKey === key;
}

export function consumeContinuationComposerFocus(key: string): boolean {
  if (!hasContinuationComposerFocus(key)) return false;
  pendingComposerFocusKey = null;
  return true;
}
