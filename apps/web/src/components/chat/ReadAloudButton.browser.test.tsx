import "~/index.css";

import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";

import { readingKeyForReply, stopReading, useIsReading } from "../../speech/readAloud";
import { act, render } from "../../../test/render";
import { ReadAloudButton } from "./ReadAloudButton";

const speech = vi.hoisted(() => ({
  texts: [] as string[],
  ends: [] as Array<() => void>,
  setPaused: vi.fn(),
}));

vi.mock("../../speech/voiceConversation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../speech/voiceConversation")>()),
  speakText: (text: string, onEnd: () => void) => {
    speech.texts.push(text);
    speech.ends.push(onEnd);
    return Object.assign(() => {}, { setPaused: speech.setPaused });
  },
}));

const THREAD = scopeThreadRef(EnvironmentId.make("environment:test"), ThreadId.make("thread:test"));

function Reply({ itemId, text }: { itemId: string; text: string }) {
  const reading = useIsReading(readingKeyForReply(THREAD, itemId));
  return <ReadAloudButton threadRef={THREAD} itemId={itemId} text={text} reading={reading} />;
}

it("reads a reply aloud and turns into its stop button while reading", async () => {
  await using screen = await render(
    <>
      <Reply itemId="item:first" text={"I fixed **the bug**.\n\n```ts\nconst x = 1;\n```"} />
      <Reply itemId="item:second" text="Tests pass." />
    </>,
    { router: false },
  );
  const labels = () =>
    [...screen.container.querySelectorAll("button")].map((button) =>
      button.getAttribute("aria-label"),
    );
  const click = (index: number) =>
    act(() => screen.container.querySelectorAll("button")[index]!.click());

  await click(0);
  expect(labels()).toEqual(["Pause reading", "Stop reading", "Read aloud"]);
  await click(0);
  expect(labels()[0]).toBe("Resume reading");
  await click(0);
  expect(speech.setPaused.mock.calls).toEqual([[true], [false]]);
  expect(speech.texts).toEqual(["I fixed the bug."]);

  await click(2);
  expect(labels()).toEqual(["Read aloud", "Pause reading", "Stop reading"]);

  await click(2);
  expect(labels()).toEqual(["Read aloud", "Read aloud"]);

  await click(0);
  await act(() => speech.ends.at(-1)?.());
  expect(labels()).toEqual(["Read aloud", "Read aloud"]);
  stopReading();
});
