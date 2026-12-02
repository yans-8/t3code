import { Image } from "expo-image";
import type { ThreadTitleMark as Mark } from "@t3tools/shared/threadTitleIcon";
import { Text, View } from "react-native";

import { twemojiArtwork } from "../lib/twemojiArtwork";

export const THREAD_TITLE_MARK_SIZE = 22;

type Subject = Extract<Mark, { kind: "svg" }>["subject"];

const illustrations = {
  account: require("../../assets/thread-title-illustrations/account.svg"),
  calendar: require("../../assets/thread-title-illustrations/calendar.svg"),
  code: require("../../assets/thread-title-illustrations/code.svg"),
  deals: require("../../assets/thread-title-illustrations/deals.svg"),
  design: require("../../assets/thread-title-illustrations/design.svg"),
  gift: require("../../assets/thread-title-illustrations/gift.svg"),
  invoice: require("../../assets/thread-title-illustrations/invoice.svg"),
  lantern: require("../../assets/thread-title-illustrations/lantern.svg"),
  mail: require("../../assets/thread-title-illustrations/mail.svg"),
  mobile: require("../../assets/thread-title-illustrations/mobile.svg"),
  notes: require("../../assets/thread-title-illustrations/notes.svg"),
  panels: require("../../assets/thread-title-illustrations/panels.svg"),
  photos: require("../../assets/thread-title-illustrations/photos.svg"),
  plate: require("../../assets/thread-title-illustrations/plate.svg"),
  presets: require("../../assets/thread-title-illustrations/presets.svg"),
  rename: require("../../assets/thread-title-illustrations/rename.svg"),
  search: require("../../assets/thread-title-illustrations/search.svg"),
  shipping: require("../../assets/thread-title-illustrations/shipping.svg"),
  speed: require("../../assets/thread-title-illustrations/speed.svg"),
  storage: require("../../assets/thread-title-illustrations/storage.svg"),
  stroller: require("../../assets/thread-title-illustrations/stroller.svg"),
  voice: require("../../assets/thread-title-illustrations/voice.svg"),
} satisfies Record<Subject, number>;

export function ThreadTitleMark(props: { readonly mark: Mark }) {
  const artwork = props.mark.kind === "emoji" ? twemojiArtwork(props.mark.emoji) : undefined;
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      pointerEvents="none"
      className="shrink-0 items-center justify-center"
      style={{ width: THREAD_TITLE_MARK_SIZE, height: THREAD_TITLE_MARK_SIZE }}
    >
      {artwork !== undefined ? (
        <Image
          source={artwork}
          contentFit="contain"
          recyclingKey={String(artwork)}
          style={{ width: THREAD_TITLE_MARK_SIZE, height: THREAD_TITLE_MARK_SIZE }}
        />
      ) : props.mark.kind === "emoji" ? (
        <Text allowFontScaling={false} style={{ fontSize: 14 }}>
          {props.mark.emoji}
        </Text>
      ) : (
        <Image
          source={illustrations[props.mark.subject]}
          contentFit="contain"
          style={{ width: THREAD_TITLE_MARK_SIZE, height: THREAD_TITLE_MARK_SIZE }}
        />
      )}
    </View>
  );
}
