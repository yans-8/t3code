import { useGT } from "gt-react-native";
import type { ReactNode } from "react";
import type { StyleProp, ViewStyle } from "react-native";

import { Menu } from "../components/ui/Menu";
import * as Haptics from "../lib/appHaptics";

const REPLY_ROW_ACTION = "reply-row";

/**
 * A long-press on a chat table row offers Reply quoting this row, the touch form of the Mac's
 * row reply icon. Without a reply handler or row text it renders the row as it is.
 */
export function ChatTableRowMenu(props: {
  readonly quote: string | null;
  readonly onReply: ((quote: string) => void) | undefined;
  /** The menu's own style, for when it takes the row's place in a layout. */
  readonly style?: StyleProp<ViewStyle>;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  const { quote, onReply } = props;
  if (!onReply || quote === null) return props.children;
  return (
    <Menu
      shouldOpenOnLongPress
      style={props.style}
      actions={[
        {
          id: REPLY_ROW_ACTION,
          title: gt("Reply quoting this row"),
          image: "arrowshape.turn.up.left",
        },
      ]}
      onPressAction={({ nativeEvent }) => {
        if (nativeEvent.event !== REPLY_ROW_ACTION) return;
        void Haptics.selectionAsync();
        onReply(quote);
      }}
    >
      {props.children}
    </Menu>
  );
}
