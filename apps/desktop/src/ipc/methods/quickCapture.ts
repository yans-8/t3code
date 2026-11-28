import { DesktopQuickCaptureState } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import * as DesktopQuickCapture from "../../quickCapture/DesktopQuickCapture.ts";
import * as IpcChannels from "../channels.ts";
import { makeIpcMethod } from "../DesktopIpc.ts";

export const getQuickCaptureState = makeIpcMethod({
  channel: IpcChannels.GET_QUICK_CAPTURE_STATE_CHANNEL,
  payload: Schema.Void,
  result: DesktopQuickCaptureState,
  handler: Effect.fn("desktop.ipc.quickCapture.getState")(function* () {
    return yield* (yield* DesktopQuickCapture.DesktopQuickCapture).state;
  }),
});

export const setQuickCaptureShortcutSuppressed = makeIpcMethod({
  channel: IpcChannels.SET_QUICK_CAPTURE_SHORTCUT_SUPPRESSED_CHANNEL,
  payload: Schema.Boolean,
  result: Schema.Void,
  handler: Effect.fn("desktop.ipc.quickCapture.setShortcutSuppressed")(function* (suppressed) {
    yield* (yield* DesktopQuickCapture.DesktopQuickCapture).setShortcutSuppressed(suppressed);
  }),
});

export const closeQuickCapture = makeIpcMethod({
  channel: IpcChannels.CLOSE_QUICK_CAPTURE_CHANNEL,
  payload: Schema.Void,
  result: Schema.Void,
  handler: Effect.fn("desktop.ipc.quickCapture.close")(function* () {
    yield* (yield* DesktopQuickCapture.DesktopQuickCapture).close;
  }),
});
