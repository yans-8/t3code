// oxlint-disable effecttsgo/node-builtin-import -- Read the frontmost Mac application's document on a global capture gesture.
import * as NodeChildProcess from "node:child_process";

const readFrontmostDocument = `
ObjC.import("AppKit");
function run() {
  const front = $.NSWorkspace.sharedWorkspace.frontmostApplication;
  if (front.isNil()) return "";
  const id = ObjC.unwrap(front.bundleIdentifier);
  const supported = ["company.thebrowser.dia", "com.google.Chrome", "company.thebrowser.Browser", "com.apple.Safari", "com.apple.mail"];
  if (!supported.includes(id)) return "";
  const app = Application(id);
  if (id === "com.apple.mail") {
    const message = app.selection()[0];
    return message ? "message://%3C" + encodeURIComponent(message.messageId()) + "%3E" : "";
  }
  const win = app.windows[0];
  if (!win.exists()) return "";
  return id === "com.apple.Safari" ? win.currentTab.url() : win.activeTab.url();
}`;

/** Missing access or an unsupported foreground app leaves the capture source empty. */
export function readCaptureSource(): Promise<string | null> {
  return new Promise((resolve) => {
    NodeChildProcess.execFile(
      "/usr/bin/osascript",
      ["-l", "JavaScript", "-e", readFrontmostDocument],
      { timeout: 1500, maxBuffer: 32_768 },
      (error, stdout) => {
        const url = URL.parse(stdout.trim());
        resolve(
          !error &&
            url &&
            ["https:", "http:", "message:"].includes(url.protocol) &&
            !url.username &&
            !url.password
            ? url.href
            : null,
        );
      },
    );
  });
}
