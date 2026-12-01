import { RegistryContext } from "@effect/atom-react";
import { resolveMessageActions } from "@t3tools/client-runtime/personal/message-actions";
import { formatSelectionQuote } from "@t3tools/client-runtime/personal/quote-reply";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts";
import * as Haptics from "../../../lib/appHaptics";
import { useGT } from "gt-react-native";
import { useContext } from "react";
import { Platform, Pressable, View, type ColorValue } from "react-native";

import { SymbolView } from "../../../components/ui/AppSymbol";
import * as Dialog from "../../../components/ui/Dialog";
import { Menu } from "../../../components/ui/Menu";
import { copyTextWithHaptic } from "../../../lib/copyTextWithHaptic";
import { environmentServerConfigsAtom } from "../../../state/server";
import { readEnvironmentScope } from "../../../state/session";
import {
  setPinnedReply,
  toggleStarredMessage,
  usePinnedReply,
  useStarredMessages,
} from "./deviceMarks";
import { type MessageActionTarget, usePersonalThreadActions } from "./PersonalThreadContext";
import { readingKeyFor } from "./readingKey";
import { toggleReadAloud, useReadingKey } from "./readAloudPlayer";
import { readPersonalThreadSettings } from "./useHostClientSettings";

// Shared across rows so device-voice fallback alerts at most once per app run.
const fallbackWarned = { current: false };

/**
 * The message's actions button (`⋯`) with the star mark when starred. On iOS it anchors a
 * native UIMenu directly to the button; on Android it opens the MessageActionSheet fallback.
 */
export function MessageMoreButton(props: {
  readonly target: MessageActionTarget;
  readonly iconColor?: ColorValue;
  readonly iconSize: number;
  readonly hidePin?: boolean;
}) {
  const gt = useGT();
  const registry = useContext(RegistryContext);
  const thread = usePersonalThreadActions();
  const pinnedItemId = usePinnedReply(thread?.threadKey ?? "");
  const starred = useStarredMessages(thread?.environmentId ?? "", thread?.threadId ?? "").has(
    props.target.messageId,
  );
  const readingKey = useReadingKey();
  if (thread === null) return null;

  const { target } = props;
  const pinned = pinnedItemId === target.itemId;
  const reading = readingKey === readingKeyFor(thread.threadKey, target.messageId);
  const starIndicator = starred ? (
    <SymbolView
      name="star.fill"
      size={props.iconSize - 2}
      tintColorClassName="accent-warning-foreground"
      accessibilityLabel={gt("Starred")}
    />
  ) : null;

  if (Platform.OS !== "ios") {
    const open = () => {
      void Haptics.selectionAsync();
      thread.openMessageActions(target);
    };
    return (
      <>
        {starIndicator}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt("Message actions")}
          onPress={open}
          onLongPress={open}
          className="size-11 items-center justify-center"
        >
          <SymbolView
            name="ellipsis"
            size={props.iconSize}
            tintColor={props.iconColor}
            tintColorClassName={props.iconColor === undefined ? "accent-icon-muted" : undefined}
            type="monochrome"
          />
        </Pressable>
      </>
    );
  }

  const actions = resolveMessageActions({
    role: target.role,
    streaming: target.streaming,
    hasText: target.text.trim().length > 0,
    canReplyToResponse: thread.canOperate,
    assistantMessageItem: target.role === "assistant",
    canSpeak: true,
    canStar: true,
    onTableRow: false,
  });

  const menuActions = [
    ...(actions.includes("copy") ? [{ id: "copy", title: gt("Copy"), image: "doc.on.doc" }] : []),
    ...(actions.includes("reply") && thread.canOperate
      ? [
          {
            id: "reply",
            title: gt("Reply", { $context: "verb, quote the message in a reply" }),
            image: "arrowshape.turn.up.left",
          },
        ]
      : []),
    ...(!props.hidePin && actions.includes("pin")
      ? [
          {
            id: "pin",
            title: pinned ? gt("Unpin") : gt("Pin to top"),
            image: pinned ? "pin.slash" : "pin",
          },
        ]
      : []),
    ...(actions.includes("read-aloud")
      ? [
          {
            id: "read-aloud",
            title: reading ? gt("Stop reading") : gt("Read aloud"),
            image: reading ? "stop.fill" : "speaker.wave.2",
          },
        ]
      : []),
    ...(actions.includes("star")
      ? [
          {
            id: "star",
            title: starred ? gt("Unstar") : gt("Star", { $context: "verb, mark a message" }),
            image: starred ? "star.slash" : "star",
          },
        ]
      : []),
  ];

  if (menuActions.length === 0) return starIndicator;

  const handleAction = (eventId: string) => {
    void Haptics.selectionAsync();
    if (eventId === "copy") {
      copyTextWithHaptic(target.text);
    } else if (eventId === "reply") {
      const quote = formatSelectionQuote(target.text);
      if (quote !== null) thread.quoteIntoComposer(quote);
    } else if (eventId === "pin") {
      setPinnedReply(thread.threadKey, pinned ? null : target.itemId);
    } else if (eventId === "star") {
      toggleStarredMessage(thread.environmentId, thread.threadId, target.messageId);
    } else if (eventId === "read-aloud") {
      const config = registry.get(environmentServerConfigsAtom).get(thread.environmentId) ?? null;
      const withCommand =
        config?.environment.capabilities.voiceReading === true &&
        config.settings.voiceReadingCommand !== "" &&
        readEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope);
      const settings = readPersonalThreadSettings();
      toggleReadAloud({
        key: readingKeyFor(thread.threadKey, target.messageId),
        markdown: target.text,
        environmentId: thread.environmentId,
        registry,
        withCommand,
        speed: settings.voiceReadingSpeed,
        onFallback: (reason) => {
          if (fallbackWarned.current) return;
          fallbackWarned.current = true;
          Dialog.alert(
            gt("Reading with the phone's voice"),
            reason ?? gt("The reading voice command did not return audio."),
          );
        },
      });
    }
  };

  return (
    <>
      {starIndicator}
      <Menu
        accessibilityRole="button"
        accessibilityLabel={gt("Message actions")}
        actions={menuActions}
        onPressAction={({ nativeEvent }) => handleAction(nativeEvent.event)}
      >
        <View accessibilityElementsHidden className="size-11 items-center justify-center">
          <SymbolView
            name="ellipsis"
            size={props.iconSize}
            tintColor={props.iconColor}
            tintColorClassName={props.iconColor === undefined ? "accent-icon-muted" : undefined}
            type="monochrome"
          />
        </View>
      </Menu>
    </>
  );
}
