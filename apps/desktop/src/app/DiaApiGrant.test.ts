import * as NodeEvents from "node:events";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { refreshDiaApiGrant } from "./DiaApiGrant.ts";

const { opened, loaded, replies, redirect, readFile } = vi.hoisted(() => ({
  opened: [] as Array<{
    show: boolean;
    webPreferences: { partition: string; nodeIntegration: boolean; sandbox: boolean };
  }>,
  loaded: [] as string[],
  replies: [] as unknown[],
  redirect: { url: "" },
  readFile: vi.fn(async () =>
    JSON.stringify({
      yan: { email: "yan@example.test", amount: 200 },
      sonam: { email: "sonam@example.test", amount: 100 },
    }),
  ),
}));

vi.mock("node:fs/promises", () => ({ readFile }));
vi.mock("electron", () => ({
  BrowserWindow: class extends NodeEvents.EventEmitter {
    private url = "";
    private destroyed = false;
    webContents = Object.assign(new NodeEvents.EventEmitter(), {
      getURL: () => this.url,
      executeJavaScript: async () => replies.shift(),
      session: {
        setPermissionRequestHandler: () => {},
        setPermissionCheckHandler: () => {},
        cookies: { flushStore: async () => {} },
      },
      setWindowOpenHandler: () => {},
      isDestroyed: () => this.destroyed,
    });
    constructor(options: (typeof opened)[number]) {
      super();
      opened.push(options);
    }
    isDestroyed() {
      return this.destroyed;
    }
    destroy() {
      this.destroyed = true;
      this.emit("closed");
    }
    async loadURL(url: string) {
      loaded.push(url);
      this.url = redirect.url || url;
    }
  },
}));

const grant = {
  remainingUsd: 53.3,
  totalUsd: 200,
  startsOn: "2026-11-08",
  expiresOn: "2026-12-08",
};

beforeEach(() => {
  opened.length = 0;
  loaded.length = 0;
  replies.length = 0;
  redirect.url = "";
});

describe("API credit reads", () => {
  it("reads with an invisible, sandboxed, dedicated session and returns just the balance", async () => {
    replies.push("verified", grant);
    expect(await refreshDiaApiGrant("yan")).toMatchObject({ status: "ok", ...grant });
    expect(opened).toMatchObject([
      {
        show: false,
        webPreferences: {
          partition: "persist:t3-api-grant-yan",
          nodeIntegration: false,
          sandbox: true,
        },
      },
    ]);
    expect(loaded).toEqual([
      "https://platform.openai.com/settings/profile/user",
      "https://platform.openai.com/settings/organization/billing/credit-grants",
    ]);
  });

  it("never navigates to billing or shows a window for a wrong or signed-out account", async () => {
    replies.push("sign-in");
    expect(await refreshDiaApiGrant("yan")).toEqual({ status: "sign-in" });
    redirect.url = "https://auth.openai.com/log-in";
    expect(await refreshDiaApiGrant("sonam")).toEqual({ status: "sign-in" });
    expect(opened.map((window) => [window.show, window.webPreferences.partition])).toEqual([
      [false, "persist:t3-api-grant-yan"],
      [false, "persist:t3-api-grant-sonam"],
    ]);
    expect(loaded.every((url) => url.endsWith("/settings/profile/user"))).toBe(true);
  });

  it("shows a window only for an explicit connection", async () => {
    replies.push("verified", grant);
    expect(await refreshDiaApiGrant("yan", true)).toMatchObject({ status: "ok" });
    expect(opened[0]?.show).toBe(true);
  });
  it("keeps the sign-in window open while a signed-out page sits on the profile URL", async () => {
    vi.useFakeTimers();
    try {
      // Signed out: Cloudflare or the app shows no profile email at the same URL.
      replies.push(null, null, "verified", grant);
      const result = refreshDiaApiGrant("yan", true);
      await vi.advanceTimersByTimeAsync(4_500);
      expect(await result).toMatchObject({ status: "ok", remainingUsd: 53.3 });
      expect(opened[0]?.show).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
  it("shares a completed automatic read between the desktop and paired-device trigger", async () => {
    replies.push("verified", grant);
    const first = await refreshDiaApiGrant("yan");
    expect(first).toMatchObject({ status: "ok" });
    expect(await refreshDiaApiGrant("yan", false, true)).toEqual(first);
    expect(opened).toHaveLength(1);
    // Explicit refresh bypasses the completed cache.
    replies.push("verified", { ...grant, remainingUsd: 52 });
    expect(await refreshDiaApiGrant("yan")).toMatchObject({ status: "ok", remainingUsd: 52 });
    expect(opened).toHaveLength(2);
  });
});
