import { describe, expect, it } from "vite-plus/test";

import { openThreadKeyFromState } from "./open-thread-key";

const state = (routes: ReadonlyArray<{ name: string; params?: object }>) =>
  ({
    index: routes.length - 1,
    routes: routes.map((route, index) => ({ key: `${route.name}-${index}`, ...route })),
  }) as never;

describe("openThreadKeyFromState", () => {
  it("names the thread the workspace shows", () => {
    expect(
      openThreadKeyFromState(
        state([
          { name: "Home" },
          { name: "Thread", params: { environmentId: "e", threadId: "t" } },
        ]),
      ),
    ).toBe("e:t");
  });

  it("is null on the list, a draft, or a page over the thread", () => {
    expect(openThreadKeyFromState(undefined)).toBeNull();
    expect(openThreadKeyFromState(state([{ name: "Home" }]))).toBeNull();
    expect(
      openThreadKeyFromState(state([{ name: "Home" }, { name: "Thread", params: { draft: {} } }])),
    ).toBeNull();
    expect(
      openThreadKeyFromState(
        state([
          { name: "Home" },
          { name: "Thread", params: { environmentId: "e", threadId: "t" } },
          { name: "ThreadFiles", params: { environmentId: "e", threadId: "t" } },
        ]),
      ),
    ).toBeNull();
  });

  it("keeps the thread under a sheet", () => {
    expect(
      openThreadKeyFromState(
        state([
          { name: "Home" },
          { name: "Thread", params: { environmentId: "e", threadId: "t" } },
          { name: "GitCommit" },
        ]),
      ),
    ).toBe("e:t");
  });
});
