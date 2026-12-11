// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-date, effecttsgo/global-timers -- Owns a short-lived isolated browser and its bounded navigation.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { BrowserWindow } from "electron";
import { readGrantPage, type GrantAccount, type GrantReading } from "./apiGrantPage.ts";

type Account = "yan" | "sonam";
type Result =
  | ({ status: "ok"; checkedAt: string } & GrantReading)
  | { status: "sign-in" | "unavailable" };

const origin = "https://platform.openai.com";
const profilePath = "/settings/profile/user";
const billingPath = "/settings/organization/billing/credit-grants";
const inFlight = new Map<Account, Promise<Result>>();
const lastRead = new Map<Account, { attemptedAt: number; result: Result }>();

function platformPage(url: string): boolean {
  try {
    const parsed = new URL(url);
    return (
      parsed.origin === origin && !/^\/(?:login|log-in|signup|auth)(?:\/|$)/.test(parsed.pathname)
    );
  } catch {
    return false;
  }
}

function allowedNavigation(url: string, connect: boolean): boolean {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:") return false;
    if (parsed.origin === origin || parsed.hostname === "auth.openai.com") return true;
    return (
      connect &&
      [
        "accounts.google.com",
        "login.microsoftonline.com",
        "login.live.com",
        "appleid.apple.com",
      ].includes(parsed.hostname)
    );
  } catch {
    return false;
  }
}

/** Signed-out pages keep the protected URL while Cloudflare or the app redirects to login,
 * so the URL alone is not proof of sign-in. The window stays open until the profile page
 * shows the configured account's email, the user closes it, or four minutes pass. */
function waitForSignIn(window: BrowserWindow, entry: GrantAccount): Promise<boolean> {
  return new Promise((resolve) => {
    const contents = window.webContents;
    let done = false;
    let checking = false;
    let leftPlatform = false;
    const finish = (success: boolean) => {
      if (done) return;
      done = true;
      clearInterval(tick);
      clearTimeout(timer);
      if (!contents.isDestroyed()) {
        contents.removeListener("did-navigate", noteNavigation);
        contents.removeListener("did-stop-loading", check);
        contents.removeListener("did-navigate-in-page", check);
      }
      window.removeListener("closed", closed);
      resolve(success);
    };
    const noteNavigation = (_event: unknown, url: string) => {
      if (!platformPage(url)) leftPlatform = true;
    };
    const check = async () => {
      if (done || checking || contents.isDestroyed()) return;
      checking = true;
      try {
        const url = contents.getURL();
        if (!platformPage(url)) return;
        if (new URL(url).pathname !== profilePath) {
          // Back from login on another platform page: return to the profile to verify.
          if (leftPlatform) {
            leftPlatform = false;
            await window.loadURL(origin + profilePath).catch(() => undefined);
          }
          return;
        }
        const result = await contents.executeJavaScript(
          `(${readGrantPage.toString()})(${JSON.stringify(profilePath)}, ${JSON.stringify(entry)}, 3000)`,
        );
        if (result === "verified") finish(true);
      } catch {
        // Navigation replaced the page mid-check; the next event or tick retries.
      } finally {
        checking = false;
      }
    };
    const closed = () => finish(false);
    const timer = setTimeout(closed, 4 * 60_000);
    const tick = setInterval(() => void check(), 2_000);
    contents.on("did-navigate", noteNavigation);
    contents.on("did-stop-loading", check);
    contents.on("did-navigate-in-page", check);
    window.once("closed", closed);
    void check();
  });
}

/** Each account signs in once to its own Chromium partition. No browser cookies or
 * tokens are read, exported, copied to settings or sent to the renderer. */
async function readGrant(account: Account, connect: boolean): Promise<Result> {
  let entry: GrantAccount | undefined;
  try {
    const config = JSON.parse(
      await NodeFSP.readFile(
        NodePath.join(NodeOS.homedir(), ".oc", "t3-api-grant-accounts.json"),
        "utf8",
      ),
    );
    entry = config[account];
  } catch {
    return { status: "unavailable" };
  }
  if (
    !entry ||
    typeof entry.email !== "string" ||
    !Number.isFinite(entry.amount) ||
    entry.amount <= 0
  )
    return { status: "unavailable" };

  const window = new BrowserWindow({
    show: connect,
    width: 920,
    height: 760,
    title: account === "yan" ? "Connect Yan’s OpenAI account" : "Connect Sonam’s OpenAI account",
    webPreferences: {
      partition: `persist:t3-api-grant-${account}`,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      backgroundThrottling: false,
    },
  });
  const contents = window.webContents;
  contents.session.setPermissionRequestHandler((_contents, _permission, callback) =>
    callback(false),
  );
  contents.session.setPermissionCheckHandler(() => false);
  contents.setWindowOpenHandler(() => ({ action: "deny" }));
  contents.on("will-navigate", (event, url) => {
    if (!allowedNavigation(url, connect)) event.preventDefault();
  });
  contents.on("will-redirect", (event, url) => {
    if (!allowedNavigation(url, connect)) event.preventDefault();
  });

  let deadline: ReturnType<typeof setTimeout> | undefined;
  try {
    const work = async (): Promise<Result> => {
      const read = (path: string) =>
        contents.executeJavaScript(
          `(${readGrantPage.toString()})(${JSON.stringify(path)}, ${JSON.stringify(entry)}, 15000)`,
        );
      if (connect) {
        // A redirect during the first load aborts it; the sign-in wait handles where it lands.
        await window.loadURL(origin + profilePath).catch(() => undefined);
        if (!(await waitForSignIn(window, entry))) return { status: "sign-in" };
      } else {
        await window.loadURL(origin + profilePath);
        if (!platformPage(contents.getURL())) return { status: "sign-in" };
        if ((await read(profilePath)) !== "verified") return { status: "sign-in" };
      }
      await window.loadURL(origin + billingPath);
      const grant = (await read(billingPath)) as GrantReading | null;
      if (!grant || typeof grant !== "object") return { status: "unavailable" };
      const { remainingUsd, totalUsd, expiresOn, startsOn } = grant;
      if (
        !Number.isFinite(remainingUsd) ||
        !Number.isFinite(totalUsd) ||
        remainingUsd < 0 ||
        remainingUsd > totalUsd ||
        totalUsd <= 0 ||
        totalUsd > entry.amount ||
        !/^\d{4}-\d{2}-\d{2}$/.test(startsOn) ||
        !/^\d{4}-\d{2}-\d{2}$/.test(expiresOn) ||
        !(Date.parse(startsOn) < Date.parse(expiresOn))
      )
        return { status: "unavailable" };
      await contents.session.cookies.flushStore();
      return {
        status: "ok",
        remainingUsd,
        totalUsd,
        startsOn,
        expiresOn,
        checkedAt: new Date().toISOString(),
      };
    };
    return await Promise.race([
      work(),
      new Promise<Result>((resolve) => {
        deadline = setTimeout(
          () => resolve({ status: "unavailable" }),
          connect ? 5 * 60_000 : 45_000,
        );
      }),
    ]);
  } catch {
    return { status: "unavailable" };
  } finally {
    if (deadline) clearTimeout(deadline);
    if (!window.isDestroyed()) window.destroy();
  }
}

export function refreshDiaApiGrant(
  account: Account,
  connect = false,
  automatic = false,
): Promise<Result> {
  const previous = inFlight.get(account);
  if (previous) return previous;
  const now = Date.now();
  const cached = lastRead.get(account);
  if (automatic && !connect && cached && now - cached.attemptedAt < 30 * 60_000)
    return Promise.resolve(cached.result);
  const result = readGrant(account, connect)
    .catch((): Result => ({ status: "unavailable" }))
    .then((result) => {
      lastRead.set(account, { attemptedAt: now, result });
      return result;
    })
    .finally(() => inFlight.delete(account));
  inFlight.set(account, result);
  return result;
}
