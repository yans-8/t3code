// @effect-diagnostics nodeBuiltinImport:off globalDate:off globalTimers:off -- Owns a short-lived native browser callback and its timeout.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";

const run = NodeUtil.promisify(NodeChildProcess.execFile);
type Result =
  | {
      status: "ok";
      remainingUsd: number;
      checkedAt: string;
      expiresOn?: string;
      startsOn?: string;
      totalUsd?: number;
    }
  | { status: "sign-in" | "unavailable" };

const openTab = `
on run argv
  tell application "/Applications/Dia.app"
    if (count of windows) is 0 then return ""
    set w to front window
    set targetProfile to first profile of w whose name is (item 1 of argv)
    set previousTab to active tab of w
    set t to make new tab at end of tabs of w with properties {URL:"about:blank"}
    if (name of active profile of w) is not (item 1 of argv) then move t to targetProfile
    set URL of t to (item 2 of argv)
    if (id of active tab of w) is (id of t) and (id of previousTab) is not (id of t) then focus previousTab
    return id of t
  end tell
end run
`;

const closeTab = `
on run argv
  tell application "/Applications/Dia.app"
    repeat with w in windows
      repeat with p in every profile of w
        set foundTabs to (every tab of p whose id is (item 1 of argv))
        if (count of foundTabs) > 0 then
          set t to item 1 of foundTabs
          set previousURL to URL of t
          close t
          return previousURL
        end if
      end repeat
    end repeat
    return ""
  end tell
end run
`;

const chromeTab = `
on run argv
  tell application "Google Chrome"
    repeat with w in windows
      repeat with t in tabs of w
        set address to URL of t
        if address contains (item 1 of argv) then
          if (item 2 of argv) is "close" then close t
          return address
        end if
      end repeat
    end repeat
    return ""
  end tell
end run
`;

export async function refreshDiaApiGrant(account: "yan" | "sonam"): Promise<Result> {
  let entry;
  try {
    entry = JSON.parse(
      await NodeFSP.readFile(
        NodePath.join(NodeOS.homedir(), ".oc", "t3-api-grant-accounts.json"),
        "utf8",
      ),
    )[account];
  } catch {
    return { status: "unavailable" };
  }
  if (
    typeof entry?.profile !== "string" ||
    typeof entry.email !== "string" ||
    !Number.isFinite(entry.amount) ||
    entry.amount <= 0
  )
    return { status: "sign-in" };

  const nonce = NodeCrypto.randomBytes(24).toString("hex");
  let resolveResult: (result: Result) => void = () => {};
  const result = new Promise<Result>((resolve) => {
    resolveResult = resolve;
  });
  const server = NodeHttp.createServer((request, response) => {
    const path = request.url ?? "/";
    if (!path.startsWith(`/${nonce}?`)) {
      response.writeHead(404).end();
      return;
    }
    const url = new URL(path, "http://127.0.0.1");
    if (request.method !== "GET" || url.pathname !== `/${nonce}`) {
      response.writeHead(404).end();
      return;
    }
    response
      .writeHead(200, {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store",
      })
      .end("Credit grant refresh finished. Return to T3.");
    const status = url.searchParams.get("status");
    const balance = url.searchParams.get("balance");
    const remainingUsd = Number(balance);
    const rawExpiry = url.searchParams.get("expiresOn") ?? "";
    const expiresOn =
      /^\d{4}-\d{2}-\d{2}$/.test(rawExpiry) && Number.isFinite(Date.parse(rawExpiry))
        ? rawExpiry
        : undefined;
    const startsOn = url.searchParams.get("startsOn") ?? "";
    const totalUsd = Number(url.searchParams.get("totalUsd"));
    const grantPeriod =
      expiresOn &&
      /^\d{4}-\d{2}-\d{2}$/.test(startsOn) &&
      Date.parse(startsOn) < Date.parse(expiresOn) &&
      Number.isFinite(totalUsd) &&
      totalUsd > 0 &&
      totalUsd >= remainingUsd &&
      totalUsd <= entry.amount
        ? { startsOn, totalUsd }
        : {};
    resolveResult(
      status === "ok" &&
        balance !== null &&
        Number.isFinite(remainingUsd) &&
        remainingUsd >= 0 &&
        remainingUsd <= entry.amount
        ? {
            status: "ok",
            remainingUsd,
            checkedAt: new Date().toISOString(),
            ...(expiresOn ? { expiresOn } : {}),
            ...grantPeriod,
          }
        : { status: status === "sign-in" ? "sign-in" : "unavailable" },
    );
  });

  const chrome = account === "sonam";
  let tab: string | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await new Promise<void>((resolve, reject) =>
      server.once("error", reject).listen(0, "127.0.0.1", resolve),
    );
    const address = server.address();
    if (!address || typeof address === "string") return { status: "unavailable" };
    const request = new URLSearchParams({
      t3Grant: nonce,
      port: String(address.port),
      email: entry.email,
      amount: String(entry.amount),
    });
    if (entry.initialGrant?.amount && entry.initialGrant?.expiresOn) {
      request.set("initialAmount", String(entry.initialGrant.amount));
      request.set("initialExpires", entry.initialGrant.expiresOn);
    }
    const url = `https://platform.openai.com/settings/profile/user#${request}`;
    if (chrome) {
      await run(
        "/usr/bin/open",
        ["-g", "-na", "Google Chrome", "--args", "--profile-directory=Sonam", url],
        { timeout: 8000 },
      );
    } else {
      ({ stdout: tab } = await run("/usr/bin/osascript", ["-e", openTab, entry.profile, url], {
        timeout: 8000,
      }));
      tab = tab.trim();
      if (!tab) return { status: "sign-in" };
    }
    const received = await Promise.race([
      result,
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), 28_000);
      }),
    ]);
    if (received) return received;
    const { stdout } = await run(
      "/usr/bin/osascript",
      ["-e", chrome ? chromeTab : closeTab, chrome ? nonce : (tab ?? ""), "close"],
      { timeout: 8000 },
    );
    if (!stdout.trim()) return { status: "unavailable" };
    tab = undefined;
    const previous = new URL(stdout.trim());
    return {
      status:
        /(^|\.)auth\.openai\.com$/.test(previous.hostname) ||
        (previous.hostname === "platform.openai.com" && previous.pathname.startsWith("/login"))
          ? "sign-in"
          : "unavailable",
    };
  } catch (error) {
    return { status: String(error).includes("first profile") ? "sign-in" : "unavailable" };
  } finally {
    if (timer) clearTimeout(timer);
    server.closeAllConnections();
    server.close();
    if (chrome) {
      await run("/usr/bin/osascript", ["-e", chromeTab, nonce, "close"], { timeout: 8000 }).catch(
        () => {},
      );
    }
    if (tab)
      await run("/usr/bin/osascript", ["-e", closeTab, tab], { timeout: 8000 }).catch(() => {});
  }
}
