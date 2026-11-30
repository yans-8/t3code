import { Atom } from "effect/reactivity";
import { appAtomRegistry } from "../../state/atom-registry";
import { readDeviceMark, writeDeviceMark } from "../threads/personal/deviceMarks";

interface Hold {
  readonly thread: string;
  readonly task: string;
  readonly reason: string;
  readonly sinceMs: number;
}

const storageKey = "t3code:native-email-holds:v1";
const revision = Atom.make(0).pipe(Atom.keepAlive);
function readHolds(): Hold[] {
  const raw = readDeviceMark(storageKey);
  return Array.isArray(raw)
    ? raw.filter(
        (hold): hold is Hold =>
          hold !== null &&
          typeof hold === "object" &&
          typeof hold.thread === "string" &&
          typeof hold.task === "string" &&
          typeof hold.reason === "string" &&
          typeof hold.sinceMs === "number",
      )
    : [];
}

export const emailHoldsAtom = Atom.make((get) => {
  get(revision);
  return new Map(readHolds().map((hold) => [hold.thread, hold]));
}).pipe(Atom.keepAlive);

export function recordEmailHold(thread: string, task: string, reason: string | null) {
  const current = readHolds();
  const prior = current.find((hold) => hold.thread === thread && hold.task === task);
  if ((prior?.reason ?? null) === reason) return;
  const next = current.filter((hold) => hold !== prior);
  if (reason !== null) next.push({ thread, task, reason, sinceMs: prior?.sinceMs ?? Date.now() });
  writeDeviceMark(storageKey, next.length ? next : null);
  appAtomRegistry.set(revision, appAtomRegistry.get(revision) + 1);
}
