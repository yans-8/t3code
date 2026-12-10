import type { MenuAction } from "@react-native-menu/menu";
import { msg, useGT, useMessages } from "gt-react-native";
import { Pressable } from "react-native";

import { useAndroidControlSizing } from "../../components/ui/useAndroidControlSizing";
import { SymbolView } from "../../components/ui/AppSymbol";
import { Menu } from "../../components/ui/Menu";

const ATTACHMENT_MENU_ACTIONS: MenuAction[] = [
  { id: "photos", title: msg("Photo Library"), image: "photo" },
  { id: "camera", title: msg("Take Photo"), image: "camera" },
  { id: "files", title: msg("Choose Files"), image: "folder" },
  { id: "liveVoice", title: msg("Start live voice"), image: "dot.radiowaves.left.and.right" },
];

export function ComposerAttachmentButton(props: {
  readonly disabled?: boolean;
  readonly size?: "regular" | "large";
  readonly supportsFiles: boolean;
  readonly showsGallery?: boolean;
  readonly onPickMedia: () => Promise<void>;
  readonly onPickCamera?: () => Promise<void>;
  readonly onPickFiles: () => Promise<void>;
  /** Live voice sits in this menu so the composer row keeps one button on the left. */
  readonly onStartLiveVoice?: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { scale } = useAndroidControlSizing();
  const hasMenu =
    (props.supportsFiles ||
      props.onPickCamera !== undefined ||
      props.onStartLiveVoice !== undefined) &&
    !props.disabled;
  const button = (
    <Pressable
      accessibilityLabel={gt`Add attachment`}
      accessibilityRole="button"
      accessibilityActions={
        hasMenu && props.showsGallery
          ? [
              ...(props.onPickCamera ? [{ name: "takePhoto", label: gt`Take Photo` }] : []),
              ...(props.supportsFiles ? [{ name: "chooseFiles", label: gt`Choose Files` }] : []),
              ...(props.onStartLiveVoice
                ? [{ name: "startLiveVoice", label: gt`Start live voice` }]
                : []),
            ]
          : undefined
      }
      onAccessibilityAction={({ nativeEvent }) => {
        if (nativeEvent.actionName === "chooseFiles") void props.onPickFiles();
        if (nativeEvent.actionName === "takePhoto") void props.onPickCamera?.();
        if (nativeEvent.actionName === "startLiveVoice") props.onStartLiveVoice?.();
      }}
      accessibilityState={{ disabled: props.disabled }}
      hitSlop={props.size === "large" ? { left: 8, right: 4 } : undefined}
      className="size-[44px] shrink-0 items-center justify-center rounded-full active:opacity-70 disabled:opacity-50"
      disabled={props.disabled}
      onPress={hasMenu && !props.showsGallery ? undefined : () => void props.onPickMedia()}
    >
      <SymbolView
        name="plus"
        size={Math.round((props.size === "large" ? 26 : 20) * scale)}
        weight="regular"
        tintColorClassName="accent-icon"
        type="monochrome"
      />
    </Pressable>
  );

  if (!hasMenu) {
    return button;
  }

  const actions = ATTACHMENT_MENU_ACTIONS.filter((action) => {
    if (action.id === "photos") return !props.showsGallery;
    if (action.id === "camera") return props.onPickCamera !== undefined;
    if (action.id === "liveVoice") return props.onStartLiveVoice !== undefined;
    return props.supportsFiles;
  });
  return (
    <Menu
      accessible={!props.showsGallery}
      accessibilityLabel={gt`Add attachment`}
      accessibilityRole="button"
      shouldOpenOnLongPress={props.showsGallery}
      actions={actions.map((action) => ({ ...action, title: m(action.title) }))}
      onPressAction={({ nativeEvent }) => {
        if (nativeEvent.event === "photos") {
          void props.onPickMedia();
        } else if (nativeEvent.event === "camera") {
          void props.onPickCamera?.();
        } else if (nativeEvent.event === "files") {
          void props.onPickFiles();
        } else if (nativeEvent.event === "liveVoice") {
          props.onStartLiveVoice?.();
        }
      }}
    >
      {button}
    </Menu>
  );
}
