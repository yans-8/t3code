import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
import { Pressable, type ColorValue } from "react-native";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { useStarredMessages } from "./deviceMarks";
import { type MessageActionTarget, usePersonalThreadActions } from "./PersonalThreadContext";

/**
 * The message's action sheet button in its action row, with the star mark when starred. The
 * message text itself keeps the system's long-press for selecting text (and Reply in the edit
 * menu), so the sheet opens from here, by tap or long-press.
 */
export function MessageMoreButton(props: {
  readonly target: MessageActionTarget;
  readonly iconColor: ColorValue;
  readonly iconSize: number;
}) {
  const gt = useGT();
  const actions = usePersonalThreadActions();
  const starred = useStarredMessages(actions?.environmentId ?? "", actions?.threadId ?? "").has(
    props.target.messageId,
  );
  if (actions === null) return null;
  const open = () => {
    void Haptics.selectionAsync();
    actions.openMessageActions(props.target);
  };
  return (
    <>
      {starred ? (
        <SymbolView
          name="star.fill"
          size={props.iconSize - 2}
          tintColorClassName="accent-warning"
          accessibilityLabel={gt("Starred")}
        />
      ) : null}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt("Message actions")}
        hitSlop={8}
        onPress={open}
        onLongPress={open}
        className="h-7 w-7 items-center justify-center"
      >
        <SymbolView
          name="ellipsis"
          size={props.iconSize}
          tintColor={props.iconColor}
          type="monochrome"
        />
      </Pressable>
    </>
  );
}
