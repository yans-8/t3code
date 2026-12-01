import type { ScopedThreadRef } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { PERSONAL_SHELL } from "../personal/personal-shell";
import { connectedEnvironmentIdsAtom } from "../../state/presentation";
import { environmentThreadShells } from "../../state/threads";

export const COMPUTER_USE_SYMBOL = "cursorarrow.rays";

type ComputerUseThread = ScopedThreadRef & { readonly title: string };

export const activeComputerUseThreadsAtom = Atom.make((get): readonly ComputerUseThread[] => {
  if (!PERSONAL_SHELL) return [];
  const connected = get(connectedEnvironmentIdsAtom);
  if (connected.length === 0) return [];
  return get(environmentThreadShells.quietThreadShellsAtom)
    .filter(
      (thread) => thread.computerUseActive === true && connected.includes(thread.environmentId),
    )
    .map((thread) => ({
      environmentId: thread.environmentId,
      threadId: thread.id,
      title: thread.title,
    }));
}).pipe(
  Atom.withEquality<readonly ComputerUseThread[]>(
    (left, right) =>
      left.length === right.length &&
      left.every((thread, index) => {
        const next = right[index];
        return (
          next?.environmentId === thread.environmentId &&
          next.threadId === thread.threadId &&
          next.title === thread.title
        );
      }),
  ),
);
