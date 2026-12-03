import { diffWordsWithSpace } from "diff";
import type { ComposerEditorSelection as Selection } from "../../components/ComposerEditor";

type Range = Selection;
const wordCharacter = /[\p{L}\p{M}\p{N}'’_-]/u;

// Speech updates are cumulative. After an edit, skip the words already placed in the editor,
// even if the recognizer revised them. Word alignment handles changes like "a name" → "Annam".
function unplacedSpeech(placed: string, transcript: string): string {
  if (!placed) return transcript;
  if (transcript === placed) return "";
  if (transcript.startsWith(placed) && /^\s/u.test(transcript.slice(placed.length))) {
    return transcript.slice(placed.length);
  }
  const changes = diffWordsWithSpace(placed, transcript, { timeout: 8 });
  const tail = changes?.at(-1);
  if (!tail?.added) return "";
  const trailingReplacement = changes?.at(-2);
  if (!trailingReplacement?.removed) return tail.value;
  const removed = trailingReplacement.value.trim().split(/\s+/u).length;
  const words = Array.from(tail.value.matchAll(/\S+/gu));
  return words.length > removed ? tail.value.slice(words[removed]!.index) : "";
}

function changedRange(before: string, after: string) {
  const limit = Math.min(before.length, after.length);
  let start = 0;
  while (start < limit && before[start] === after[start]) start++;
  // Native selection and JS string offsets are UTF-16. Do not split an emoji.
  if (/[\uD800-\uDBFF]/u.test(before.charAt(start - 1))) start--;
  let suffix = 0;
  while (
    suffix < limit - start &&
    before[before.length - 1 - suffix] === after[after.length - 1 - suffix]
  )
    suffix++;
  return {
    start,
    end: before.length - suffix,
    insertion: after.slice(start, after.length - suffix),
  };
}

export class LiveDictationDraft {
  text: string;
  selection: Selection;
  private untouched: Range[] = [];
  private partial = "";
  private placed = "";
  private tail: Range;

  constructor(text: string, selection: Selection) {
    this.text = text;
    this.selection = selection;
    const caret = Math.min(selection.end, text.length);
    this.tail = { start: caret, end: caret };
  }

  receive(transcript: string) {
    this.partial = transcript;
    const tail = unplacedSpeech(this.placed, transcript).trim();
    const before = this.text.slice(0, this.tail.start);
    const after = this.text.slice(this.tail.end);
    const spaceBefore =
      tail &&
      before &&
      /[\p{L}\p{M}\p{N}.!?,:;)]/u.test(before.at(-1) ?? "") &&
      wordCharacter.test(tail[0] ?? "")
        ? " "
        : "";
    const spaceAfter =
      tail && after && wordCharacter.test(after[0] ?? "") && wordCharacter.test(tail.at(-1) ?? "")
        ? " "
        : "";
    const insertion = spaceBefore + tail + spaceAfter;
    const { start, end } = this.tail;
    const position = (index: number) =>
      index < start
        ? index
        : index >= end
          ? index + insertion.length - (end - start)
          : start + insertion.length;
    if (this.text.slice(start, end) === insertion) return false;
    this.splice(start, end, insertion, true);
    this.selection = { start: position(this.selection.start), end: position(this.selection.end) };
    this.tail = { start, end: start + insertion.length };
    return true;
  }

  edit(next: string, previous = this.text) {
    if (previous === next) return;
    const change = changedRange(previous, next);
    // A native edit can arrive while a newer transcript is rendering. Rebase the edit from the
    // text the editor actually saw onto the current document.
    const newer = changedRange(previous, this.text);
    const offset = (position: number) =>
      position <= newer.start
        ? position
        : position >= newer.end
          ? position + newer.insertion.length - (newer.end - newer.start)
          : Math.min(newer.start + newer.insertion.length, position);
    const start = offset(change.start);
    const end = offset(change.end);
    const joinsLeftWord = wordCharacter.test(change.insertion.charAt(0));
    const joinsRightWord = wordCharacter.test(change.insertion.at(-1) ?? "");
    const touchesVoice = this.untouched.some((range) =>
      start === end
        ? (range.start < start && start < range.end) ||
          (range.end === start && joinsLeftWord) ||
          (range.start === start && joinsRightWord)
        : range.start < end && range.end > start,
    );
    let keepStart = start;
    let keepEnd = end;
    if (touchesVoice) {
      if (wordCharacter.test(this.text.charAt(start)) || joinsLeftWord) {
        while (keepStart > 0 && wordCharacter.test(this.text.charAt(keepStart - 1))) keepStart--;
      }
      if (wordCharacter.test(this.text.charAt(end - 1)) || joinsRightWord) {
        while (keepEnd < this.text.length && wordCharacter.test(this.text.charAt(keepEnd)))
          keepEnd++;
      }
      // Retain a single separator that joins a corrected word to surrounding manual text.
      if (this.text.charAt(keepStart - 1) === " " && this.isManual(keepStart - 2)) keepStart--;
      if (this.text.charAt(keepEnd) === " " && this.isManual(keepEnd + 1)) keepEnd++;
    }
    const replacement =
      this.text.slice(keepStart, start) + change.insertion + this.text.slice(end, keepEnd);
    const shift = replacement.length - (keepEnd - keepStart);
    const caret = start + change.insertion.length;
    this.splice(keepStart, keepEnd, replacement, false);
    this.selection = { start: caret, end: caret };
    if (keepEnd <= this.tail.start) {
      this.tail = { start: this.tail.start + shift, end: this.tail.end + shift };
    } else if (
      keepStart < this.tail.end ||
      (this.tail.start === this.tail.end && keepStart === this.tail.start)
    ) {
      this.moveSpeechTo(Math.max(caret, this.tail.end + shift));
    }
  }

  select(selection: Selection) {
    if (selection.start === this.selection.start && selection.end === this.selection.end)
      return false;
    this.selection = selection;
    this.moveSpeechTo(selection.end);
    return true;
  }

  private isManual(index: number) {
    return (
      index >= 0 &&
      index < this.text.length &&
      !this.untouched.some((range) => range.start <= index && index < range.end)
    );
  }

  private moveSpeechTo(position: number) {
    this.placed = this.partial;
    const caret = Math.min(position, this.text.length);
    this.tail = { start: caret, end: caret };
  }

  private splice(start: number, end: number, text: string, dictated: boolean) {
    const shift = text.length - (end - start);
    const untouched: Range[] = [];
    for (const range of this.untouched) {
      if (range.start < start)
        untouched.push({ start: range.start, end: Math.min(range.end, start) });
      if (range.end > end)
        untouched.push({ start: Math.max(range.start, end) + shift, end: range.end + shift });
    }
    if (dictated && text.length) untouched.push({ start, end: start + text.length });
    this.untouched = untouched.sort((a, b) => a.start - b.start);
    this.text = this.text.slice(0, start) + text + this.text.slice(end);
  }

  speechOnly() {
    return this.untouched.map((range) => this.text.slice(range.start, range.end)).join(" ");
  }

  withoutSpeech(): { text: string; selection: Selection } {
    const removed: { start: number; end: number; separator: string }[] = [];
    for (const range of this.untouched) {
      const previous = removed.at(-1);
      if (previous?.end === range.start) previous.end = range.end;
      else removed.push({ ...range, separator: "" });
    }
    let text = "";
    let offset = 0;
    for (const range of removed) {
      text += this.text.slice(offset, range.start);
      // Two retained words may have had only dictated words and spaces between them.
      if (
        wordCharacter.test(text.at(-1) ?? "") &&
        wordCharacter.test(this.text.charAt(range.end)) &&
        /\s/u.test(this.text.slice(range.start, range.end))
      ) {
        range.separator = " ";
        text += range.separator;
      }
      offset = range.end;
    }
    text += this.text.slice(offset);
    const position = (index: number) =>
      removed.reduce((next, range) => {
        const count = Math.max(0, Math.min(index, range.end) - range.start);
        return next - count + (count && index >= range.end ? range.separator.length : 0);
      }, index);
    return {
      text,
      selection: { start: position(this.selection.start), end: position(this.selection.end) },
    };
  }
}
