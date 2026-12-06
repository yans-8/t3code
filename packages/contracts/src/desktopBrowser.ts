import * as Schema from "effect/Schema";

import { TrimmedNonEmptyString } from "./baseSchemas.ts";
import { ApiGrantAccount, ApiGrantReading } from "./settings.ts";

const TabKey = {
  threadId: TrimmedNonEmptyString,
  tabId: TrimmedNonEmptyString,
};

export const DesktopApiGrantResult = Schema.Union([
  Schema.Struct({ status: Schema.Literal("ok"), ...ApiGrantReading.fields }),
  Schema.Struct({ status: Schema.Literals(["sign-in", "unavailable"]) }),
]);
export type DesktopApiGrantResult = typeof DesktopApiGrantResult.Type;

export const DesktopBrowserEvent = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("apiGrantResult"),
    requestId: TrimmedNonEmptyString,
    result: DesktopApiGrantResult,
  }),
  Schema.Struct({ type: Schema.Literal("attached"), ...TabKey }),
  /** Its `<webview>` went away: closed, crashed, swapped, or devtools took the debugger. */
  Schema.Struct({ type: Schema.Literal("detached"), ...TabKey }),
  Schema.Struct({ type: Schema.Literal("cdp"), ...TabKey, message: Schema.String }),
  /**
   * The tab's page failed to load. The desktop starts a tab's first load before
   * the server connects, so the server cannot always observe the failure itself.
   */
  Schema.Struct({
    type: Schema.Literal("loadFailed"),
    ...TabKey,
    url: Schema.String,
    code: Schema.Int,
    description: Schema.String,
  }),
  /** Its `<webview>` started or stopped being on screen in a desktop window. */
  Schema.Struct({ type: Schema.Literal("shown"), ...TabKey, shown: Schema.Boolean }),
]);
export type DesktopBrowserEvent = typeof DesktopBrowserEvent.Type;

export const DesktopBrowserCommand = Schema.Union([
  // Only the host can request a read, not open a sign-in window or access the browser session.
  Schema.Struct({
    type: Schema.Literal("apiGrantRead"),
    requestId: TrimmedNonEmptyString,
    account: ApiGrantAccount,
  }),
  Schema.Struct({ type: Schema.Literal("cdp"), ...TabKey, message: Schema.String }),
  Schema.Struct({ type: Schema.Literal("release"), ...TabKey }),
  Schema.Struct({
    type: Schema.Literal("pointer"),
    ...TabKey,
    phase: Schema.Literals(["move", "click"]),
    x: Schema.Finite,
    y: Schema.Finite,
  }),
  /** The size a streamed viewer asks for; the page takes it only while no desktop window shows it. */
  Schema.Struct({
    type: Schema.Literal("viewerSize"),
    ...TabKey,
    size: Schema.NullOr(Schema.Struct({ width: Schema.Int, height: Schema.Int })),
  }),
  /** Whether an agent turn runs on the thread, so the tabs it uses stay focused between steps. */
  Schema.Struct({
    type: Schema.Literal("turn"),
    threadId: TrimmedNonEmptyString,
    active: Schema.Boolean,
  }),
]);
export type DesktopBrowserCommand = typeof DesktopBrowserCommand.Type;
