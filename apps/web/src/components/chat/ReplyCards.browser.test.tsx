import {
  CheckpointRef,
  EnvironmentId,
  ProjectId,
  RunId,
  ThreadId,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { describe, expect, it, onTestFinished, vi } from "vite-plus/test";

import "~/index.css";
import { useDiffPanelStore } from "../../diffPanelStore";
import { useRightPanelStore } from "../../rightPanelStore";
import { environmentThreadDetails } from "../../state/threads";
import { render } from "../../../test/render";
import { AssistantReplyCards, RunTaskProgress } from "./ReplyCards";
import { TimelineRowCtx } from "./timelineRowContext";

const stub = vi.hoisted(() => ({ summary: null as unknown }));

vi.mock(import("~/assets/assetUrls"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    useAssetUrlState: (() => ({
      _tag: "Success",
      url: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
    })) as never,
  };
});
vi.mock(import("~/state/entities"), async (original) => ({
  ...(await original()),
  useQuietThreadShell: (() => ({ projectId: ProjectId.make("project") })) as never,
}));
vi.mock(import("~/state/pullRequests"), async (original) => ({
  ...(await original()),
  useLinkedThreadPullRequestSummary: (() => stub.summary) as never,
}));

const THREAD_REF: ScopedThreadRef = {
  environmentId: EnvironmentId.make("environment-local"),
  threadId: ThreadId.make("thread-1"),
};
const RUN_ID = RunId.make("run-1");

function withRow(children: React.ReactNode, overrides: Record<string, unknown> = {}) {
  return (
    <TimelineRowCtx
      value={
        {
          threadRef: THREAD_REF,
          workspaceRoot: "/repo",
          onImageExpand: () => {},
          openPullRequest: () => {},
          ...overrides,
        } as never
      }
    >
      {children}
    </TimelineRowCtx>
  );
}

function stubCheckpoints(files: ReadonlyArray<readonly [string, number, number]>) {
  const spy = vi.spyOn(environmentThreadDetails, "checkpointSummariesAtom").mockReturnValue(
    Atom.make([
      {
        runId: RUN_ID,
        checkpointTurnCount: 3,
        checkpointRef: CheckpointRef.make("ref"),
        status: "ready",
        files: files.map(([path, additions, deletions]) => ({
          path,
          kind: "modified",
          additions,
          deletions,
        })),
        assistantMessageId: null,
        completedAt: "2026-12-09T08:00:00.000Z",
      },
    ]) as never,
  );
  onTestFinished(() => spy.mockRestore());
}

describe("AssistantReplyCards", () => {
  it("shows link cards, a pull request's known facts, and nothing for plain replies", async () => {
    stub.summary = {
      title: "Duo redesign",
      state: "open",
      checksState: "passing",
      additions: 1284,
      deletions: 312,
      reviewDecision: "approved",
    };
    onTestFinished(() => {
      stub.summary = null;
    });
    const openPullRequest = vi.fn();
    await using screen = await render(
      withRow(
        <AssistantReplyCards
          text={[
            "[Venus call deck](https://docs.google.com/presentation/d/1AbCdEf/edit)",
            "https://github.com/pingdotgg/t3code/pull/412",
            "Bought from [Amazon](https://amazon.com/dp/B0EXAMPLE), no card for that one.",
          ].join("\n\n")}
          runId={null}
          lastOfRun={false}
        />,
        { openPullRequest },
      ),
    );
    const cards = screen.container.querySelectorAll("[data-reply-link-card]");
    expect([...cards].map((card) => card.getAttribute("data-reply-link-card"))).toEqual([
      "google-slides",
      "github-pull",
    ]);
    expect(cards[0]?.textContent).toContain("Venus call deck");
    expect(cards[0]?.textContent).toContain("Google Slides");
    expect(cards[1]?.textContent).toContain("Duo redesign");
    const facts = screen.container.querySelector("[data-reply-pr-facts]")?.textContent ?? "";
    expect(facts).toContain("Open");
    expect(facts).toContain("Checks passed");
    expect(facts).toContain("Approved");
    expect(facts).toContain("+1.3k");
    await screen.getByRole("link", { name: /Duo redesign/u }).click();
    expect(openPullRequest).toHaveBeenCalledWith(
      expect.anything(),
      "https://github.com/pingdotgg/t3code/pull/412",
    );

    await screen.rerender(
      withRow(<AssistantReplyCards text="All done." runId={null} lastOfRun={false} />),
    );
    expect(screen.container.querySelector("[data-reply-cards]")).toBeNull();
  });

  it("lists the turn's files with bars and opens the diff at the clicked file", async () => {
    stubCheckpoints([
      ["apps/mobile/src/needsYou.ts", 141, 0],
      ["apps/mobile/src/DuoTabRail.tsx", 184, 12],
    ]);
    await using screen = await render(
      withRow(<AssistantReplyCards text="Done." runId={RUN_ID} lastOfRun />),
    );
    const card = screen.container.querySelector("[data-reply-files-changed]");
    expect(card?.textContent).toContain("2 files changed");
    const rows = [...(card?.querySelectorAll("li") ?? [])].map((row) => row.textContent);
    expect(rows[0]).toContain("DuoTabRail.tsx");
    expect(rows[1]).toContain("needsYou.ts");
    await screen
      .getByRole("button", { name: /^Open the diff of apps\/mobile\/src\/needsYou\.ts,/u })
      .click();
    const key = `${THREAD_REF.environmentId}:${THREAD_REF.threadId}`;
    expect(useDiffPanelStore.getState().byThreadKey[key]).toMatchObject({
      kind: "turn",
      turnId: RUN_ID,
      filePath: "apps/mobile/src/needsYou.ts",
    });
    expect(JSON.stringify(useRightPanelStore.getState())).toContain("diff");
  });

  it("shows no files card on a reply that is not its run's last", async () => {
    stubCheckpoints([["a/b.ts", 1, 1]]);
    await using screen = await render(
      withRow(<AssistantReplyCards text="Still going." runId={RUN_ID} lastOfRun={false} />),
    );
    expect(screen.container.querySelector("[data-reply-files-changed]")).toBeNull();
  });

  it("strips screenshots named by path and opens them as one gallery", async () => {
    const onImageExpand = vi.fn();
    await using screen = await render(
      withRow(
        <AssistantReplyCards
          text="Captured `/repo/shots/home.png` and /repo/shots/sheet.png."
          runId={null}
          lastOfRun={false}
        />,
        { onImageExpand },
      ),
    );
    const strip = screen.container.querySelector("[data-reply-images]");
    expect(strip?.textContent).toContain("2 screenshots");
    await vi.waitFor(() => expect(strip?.querySelectorAll("img")).toHaveLength(2));
    await screen.getByRole("button", { name: "Preview sheet.png" }).click();
    expect(onImageExpand).toHaveBeenCalledWith(
      expect.objectContaining({
        index: 1,
        images: [
          expect.objectContaining({ name: "home.png" }),
          expect.objectContaining({ name: "sheet.png" }),
        ],
      }),
    );
  });
});

describe("RunTaskProgress", () => {
  it("shows done of total with a bar and the running step", async () => {
    const spy = vi.spyOn(environmentThreadDetails, "quietThreadAtom").mockReturnValue(
      Atom.make({
        projection: {
          plans: [
            {
              runId: RUN_ID,
              kind: "todo_list",
              status: "active",
              steps: [
                { id: "1", text: "Read", status: "completed" },
                { id: "2", text: "Build the cards", status: "running" },
                { id: "3", text: "Test", status: "pending" },
              ],
            },
          ],
        },
      }) as never,
    );
    onTestFinished(() => spy.mockRestore());
    await using screen = await render(<RunTaskProgress threadRef={THREAD_REF} runId={RUN_ID} />);
    const card = screen.container.querySelector("[data-run-task-progress]");
    expect(card?.textContent).toContain("Build the cards");
    expect(card?.textContent).toContain("1 of 3");
    expect(screen.getByRole("progressbar").element().getAttribute("aria-valuenow")).toBe("1");
  });
});
