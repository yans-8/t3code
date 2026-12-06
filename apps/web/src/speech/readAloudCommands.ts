import type { AnyRouter } from "@tanstack/react-router";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { msg } from "gt-react";

import { isCommandPaletteOpen } from "../commandPaletteBus";
import { toastManager } from "../components/ui/toast";
import { m } from "../i18n/messages";
import { registerCommands } from "../shortcuts/dispatcher";
import { readLatestAssistantReply } from "../state/entities";
import { resolveThreadRouteRef } from "../threadRoutes";
import { isLiveVoiceActive, stopActiveLiveVoice } from "./liveVoiceSession";
import { currentReadingKey, stopReading, toggleReadingReply } from "./readAloud";
import { replyProse } from "./voiceConversation";

/** Reads the thread's latest reply aloud, or stops it when it is the one being read. */
export function toggleReadingLastReply(threadRef: ScopedThreadRef): void {
  const reply = readLatestAssistantReply(threadRef);
  if (reply === null) {
    toastManager.add({ type: "info", title: m(msg("No reply to read yet")) });
    return;
  }
  toggleReadingReply(threadRef, reply.id, replyProse(reply.text));
}

/**
 * Bubble phase, so a menu, dialog or composer popup that claims Escape closes first and the next
 * Escape stops the reading.
 */
export function registerReadAloudCommands(router: AnyRouter): () => void {
  return registerCommands(
    {
      "speech.stop": (event) => {
        // Live voice first: while it runs, Escape ends the conversation.
        if (!stopActiveLiveVoice() && !stopReading()) return false;
        event.preventDefault();
        event.stopPropagation();
      },
      "speech.readLastReply": (event) => {
        const threadRef = resolveThreadRouteRef(router.state.matches.at(-1)?.params ?? {});
        if (threadRef === null || isCommandPaletteOpen()) return false;
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat) toggleReadingLastReply(threadRef);
      },
    },
    {
      when: (event) =>
        !(event.target instanceof Element && event.target.closest("[data-keybinding-capture]")),
      context: () => ({ readingAloud: currentReadingKey() !== null || isLiveVoiceActive() }),
    },
  );
}
