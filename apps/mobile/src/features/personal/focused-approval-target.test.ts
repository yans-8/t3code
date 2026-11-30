import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { emailCardKey, parseEmailBlock } from "@t3tools/client-runtime/personal/email-cards";
import { updateEmailCardStates } from "../threads/personal/deviceMarks";

const environmentId = EnvironmentId.make("mac");
const origin = { environmentId, threadId: ThreadId.make("ember") };
const source = { environmentId, threadId: ThreadId.make("acme") };
const registry = AtomRegistry.make();
const queue = Atom.make([
  { key: scopedThreadKey(source), ref: source, sinceMs: 1, reviewCompletion: true },
]);
const shell = Atom.make({ deletedAt: null, latestRun: { runId: "run" }, title: "Acme mail" });
const readSnapshot = vi.fn();
const context = { atom: null as Atom.Atom<unknown> | null };
vi.mock("@effect/atom-react", () => ({
  useAtomValue: (atom: Atom.Atom<unknown>) => {
    context.atom = atom;
    return registry.get(atom);
  },
}));
vi.mock("../../connection/runtime", () => ({ connectionAtomRuntime: {} }));
vi.mock("@t3tools/client-runtime/state/runtime", () => ({
  createEnvironmentQueryAtomFamily: () => readSnapshot,
}));
vi.mock("../../state/threads", () => ({
  environmentThreadShells: { quietThreadShellAtom: () => shell },
}));
vi.mock("./email-review-holds", () => ({ emailHoldsAtom: Atom.make(new Map()) }));
vi.mock("./needs-you-state", () => ({ needsYouQueueAtom: queue }));

it("discovers mail without opening its thread, advances on Skip, and retires exactly the confirmed revision", async () => {
  const { useFocusedApprovalTarget, recordFocusedApprovalReceipt } =
    await import("./focused-approval-target");
  const draft = (task: string, body: string) =>
    parseEmailBlock(
      JSON.stringify({ task_id: task, code: "v1", subject: task, to: "priya@example.com", body }),
    )!;
  const a = draft("samples", "First request");
  const b = draft("tracking", "Second request");
  const candidates = Atom.make(
    AsyncResult.success(
      [a, b].map((draft) => ({ draft, messageId: "reply", sourceText: "Priya asked for dates." })),
    ),
  );
  readSnapshot.mockReturnValue(candidates);
  expect(useFocusedApprovalTarget(source)).toBeNull();
  expect(readSnapshot).not.toHaveBeenCalled();
  expect(useFocusedApprovalTarget(origin)?.draft.taskId).toBe("samples");
  const stop = registry.mount(context.atom!);
  try {
    updateEmailCardStates(scopedThreadKey(source), (current) => ({
      ...current,
      [emailCardKey(a)]: "skipped",
    }));
    expect(useFocusedApprovalTarget(origin)?.draft.taskId).toBe("tracking");
    recordFocusedApprovalReceipt(source, b);
    expect(useFocusedApprovalTarget(origin)).toBeNull();
    const revised = draft("tracking", "New text with reused code");
    registry.set(
      candidates,
      AsyncResult.success([
        { draft: revised, messageId: "revision", sourceText: "Factory date changed." },
      ]),
    );
    expect(useFocusedApprovalTarget(origin)?.draft.body).toBe(revised.body);
  } finally {
    stop();
    registry.dispose();
  }
});
