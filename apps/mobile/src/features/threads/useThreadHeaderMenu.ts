import { useContext } from "react";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { ContinuationContext } from "./personal/ContextRing";
import type { MenuAction } from "@react-native-menu/menu";
import { useNavigation } from "@react-navigation/native";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { effectiveSnoozed, canSnooze } from "@t3tools/client-runtime/state/thread-settled";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { parseMoveToFolderChoice } from "@t3tools/client-runtime/state/thread-folders";
import { threadChipCopyTarget } from "@t3tools/client-runtime/thread-reference";
import { MessageId, type ExecutionEnvironmentCapabilities } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { Platform } from "react-native";

import type { AppBarMenu, AppBarMenuItem } from "../../components/ui/AppBar.types";
import * as Dialog from "../../components/ui/Dialog";
import { useNowAfter } from "../../lib/clock";
import { resolveThreadListV2SnoozeGateExpiryMs } from "./threadListV2";
import { copyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { copyThreadReference } from "../../lib/copyThreadReference";
import { threadCanArchive } from "../home/threadArchive";
import type { useThreadListActions } from "../home/useThreadListActions";
import { useSelectWorkspaceTab } from "../layout/workspace/useSelectWorkspaceTab";
import { applyMoveToFolderChoice } from "../personal/folders/threadFolderActions";
import {
  buildMoveToFolderMenuItem,
  layoutThreadRowMenu,
  useThreadRowFolders,
  useThreadRowMenuLayout,
} from "../personal/folders/threadRowMenu";
import { PERSONAL_SHELL } from "../personal/personal-shell";
import { setSessionCoordinator } from "../personal/session/sessionState";
import type { StarredJumpTarget } from "./personal/starredMessages";
import { buildThreadTitleRegenerationMenuItems } from "./thread-title-regeneration-menu";
import {
  setVoiceConversationThread,
  useVoiceConversationThread,
} from "../voice-input/useVoiceConversation";
import { setLiveVoiceThread, useLiveVoiceThread } from "../voice-input/useLiveVoice";
import { hasLiveVoiceSupport } from "../voice-input/liveVoiceConnection";
import { requestThreadMessageJump } from "./threadMessageJump";

export function useThreadHeaderMenu(props: {
  readonly thread: EnvironmentThreadShell | undefined;
  readonly canOperate: boolean;
  readonly capabilities: ExecutionEnvironmentCapabilities | undefined;
  readonly openSnooze: () => void;
  readonly openFind?: (() => void) | undefined;
  /** This device's starred messages in the thread, listed in a submenu that jumps to each. */
  readonly starred?: ReadonlyArray<StarredJumpTarget> | undefined;
  readonly actions: ReturnType<typeof useThreadListActions>;
}): AppBarMenu | null {
  const continuation = useContext(ContinuationContext);
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const selectTab = useSelectWorkspaceTab();
  const layout = useThreadRowMenuLayout();
  const folders = useThreadRowFolders();
  const { thread, capabilities, actions } = props;
  const graceEnd =
    capabilities?.threadSnooze && thread
      ? resolveThreadListV2SnoozeGateExpiryMs(thread, { now: thread.latestUserMessageAt ?? "" })
      : null;
  const wakesAt = capabilities?.threadSnooze ? thread?.snoozedUntil : null;
  const nextSnoozeChange = wakesAt ? Date.parse(wakesAt) : graceEnd === null ? null : graceEnd + 1;
  const nowMs = useNowAfter(nextSnoozeChange);
  const voiceConversationThread = useVoiceConversationThread();
  const liveVoiceThread = useLiveVoiceThread();
  if (!PERSONAL_SHELL || thread === undefined) return null;
  const threadKey = scopedThreadKey(thread.environmentId, thread.id);
  const voiceConversationOn = voiceConversationThread === threadKey;
  const liveVoiceOn = liveVoiceThread === threadKey;
  const entries: MenuAction[] = [
    { id: "open-session-mode", title: gt("Open in Session"), image: "rectangle.split.2x1" },
    { id: "copy-thread", title: gt("Copy thread"), image: "text.bubble" },
    { id: "copy-thread-id", title: gt("Copy thread ID"), image: "doc.on.doc" },
  ];
  const callbacks: Record<string, () => void> = {
    "open-session-mode": () => {
      setSessionCoordinator(scopeThreadRef(thread.environmentId, thread.id));
      selectTab("session");
    },
    "copy-thread": () => {
      const target = threadChipCopyTarget(
        { environmentId: thread.environmentId, threadId: thread.id },
        thread.title,
        undefined,
        m,
      );
      void copyThreadReference(target).then((copied) => {
        if (!copied) Dialog.alert(target.failureTitle, gt("Try copying this thread again."));
      });
    },
    "copy-thread-id": () => copyTextWithHaptic(thread.id, { target: "thread-id" }),
  };

  if (props.canOperate && thread.archivedAt !== null) {
    entries.unshift({
      id: "unarchive",
      title: gt("Unarchive", { $context: "verb, swipe action" }),
      image: "arrow.uturn.backward",
    });
    callbacks.unarchive = () => void actions.unarchiveThread(thread);
  }

  if (props.canOperate && thread.archivedAt === null) {
    entries.push(
      buildMoveToFolderMenuItem(folders, thread.source.tags, m),
      {
        id: "rename",
        title: gt("Rename", { $context: "verb, thread action" }),
        image: "square.and.pencil",
      },
      ...buildThreadTitleRegenerationMenuItems(
        {
          supported: capabilities?.threadTitleRegeneration === true,
          isRegenerating: thread.titleRegeneration != null,
        },
        m,
      ),
    );
    callbacks.rename = () => actions.renameThread(thread);
    callbacks["regenerate-title"] = () => void actions.regenerateThreadTitle(thread);
    if (threadCanArchive(thread.runtime)) {
      entries.push({
        id: "archive",
        title: gt("Archive", { $context: "verb, thread action" }),
        image: "archivebox",
      });
      callbacks.archive = () => {
        void actions.archiveThread(thread).then((archived) => {
          if (archived && Platform.OS === "ios" && navigation.isFocused()) {
            selectTab("threads", { columns: false });
          }
        });
      };
    }
    if (capabilities?.threadSnooze) {
      const now = new Date(nowMs).toISOString();
      if (effectiveSnoozed(thread, { now })) {
        entries.push({ id: "unsnooze", title: gt("Wake thread"), image: "clock" });
        callbacks.unsnooze = () => void actions.unsnoozeThread(thread);
      } else if (canSnooze(thread, { now })) {
        entries.push({
          id: "snooze",
          title: gt("Snooze", { $context: "verb, thread action" }),
          image: "clock",
        });
        callbacks.snooze = props.openSnooze;
      }
    }
    if (capabilities?.threadPinning) {
      const pinned = thread.pinnedAt != null;
      entries.push(
        pinned
          ? {
              id: "unpin",
              title: gt("Unpin", { $context: "verb, thread action" }),
              image: "pin.slash",
            }
          : { id: "pin", title: gt("Pin", { $context: "verb, thread action" }), image: "pin" },
      );
      callbacks.pin = () => void actions.pinThread(thread);
      callbacks.unpin = () => void actions.unpinThread(thread);
    }
  }
  if (props.openFind) {
    entries.push({ id: "find", title: gt("Find in thread"), image: "magnifyingglass" });
    callbacks.find = props.openFind;
  }
  const menuItem = (entry: MenuAction): AppBarMenuItem => {
    const id = entry.id ?? entry.title;
    if (entry.subactions) {
      return { id, title: entry.title, icon: entry.image, items: entry.subactions.map(menuItem) };
    }
    return {
      id,
      title: entry.title,
      icon: entry.image,
      disabled: entry.attributes?.disabled,
      selected: entry.state === "on",
      onPress: () => {
        const choice = parseMoveToFolderChoice(id);
        if (choice !== null) void applyMoveToFolderChoice([thread], choice);
        else callbacks[id]?.();
      },
    };
  };
  const starred = props.starred ?? [];
  const starredItem: AppBarMenuItem | null =
    starred.length === 0
      ? null
      : {
          id: "starred-messages",
          title: gt("Starred messages"),
          icon: "star",
          items: starred.map((target) => ({
            id: `starred:${target.messageId}`,
            title: target.preview ?? gt("Earlier message"),
            subtitle:
              target.role === "user"
                ? gt("You", { $context: "author of a starred message" })
                : target.role === "assistant"
                  ? gt("Reply", { $context: "noun, an assistant reply" })
                  : gt("In earlier history"),
            icon:
              target.role === "user" ? "person" : target.role === null ? "clock" : "bubble.left",
            onPress: () =>
              requestThreadMessageJump(
                scopedThreadKey(thread.environmentId, thread.id),
                MessageId.make(target.messageId),
              ),
          })),
        };
  return {
    title: gt("Thread actions"),
    icon: "ellipsis",
    items: [
      ...(continuation?.supported && props.canOperate && thread.archivedAt === null
        ? [
            {
              id: "continue-in-new-thread",
              title: gt("Continue in new thread"),
              icon: "plus.bubble",
              disabled: continuation.continuing || continuation.disabledReason !== null,
              onPress: () =>
                void continuation.onContinue(continuation.reviewDisabledReason ? "keep" : "review"),
            },
          ]
        : []),
      ...(props.canOperate && thread.archivedAt === null
        ? [
            {
              id: "voice-conversation",
              title: voiceConversationOn ? gt("End voice conversation") : gt("Voice conversation"),
              icon: "waveform",
              selected: voiceConversationOn,
              onPress: () => {
                // One microphone: a voice conversation ends live voice.
                if (!voiceConversationOn) setLiveVoiceThread(null);
                setVoiceConversationThread(voiceConversationOn ? null : threadKey);
              },
            },
            // Full-duplex GPT-Live voice; the host pays with a provider's OpenAI API key.
            ...(hasLiveVoiceSupport && capabilities?.voiceLive === true
              ? [
                  {
                    id: "live-voice",
                    title: liveVoiceOn ? gt("End live voice") : gt("Live voice"),
                    icon: "waveform.circle",
                    selected: liveVoiceOn,
                    onPress: () => setLiveVoiceThread(liveVoiceOn ? null : threadKey),
                  },
                ]
              : []),
          ]
        : []),
      ...(starredItem ? [starredItem] : []),
      ...layoutThreadRowMenu(entries, layout, { nested: true }, m).map(menuItem),
      {
        id: "customize-menu",
        title: gt("Customize menu"),
        icon: "slider.horizontal.3",
        onPress: () => navigation.navigate("SettingsPersonal"),
      },
    ],
  };
}
