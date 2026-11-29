import type { LegendListRef } from "@legendapp/list/react-native";
import {
  nearestScrubberIndex,
  SCRUBBER_DRAG_THRESHOLD_PX,
  SCRUBBER_MIN_MESSAGES,
  scrubberFractionalIndex,
  scrubberScrollOffset,
  scrubberTickTopPercent,
} from "@t3tools/client-runtime/personal/message-scrubber";
import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
import { useRef, useState, type RefObject } from "react";
import { View, type GestureResponderEvent } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { cn } from "../../../lib/cn";
import type { ScrubberMessage } from "./scrubberMessages";

const RAIL_WIDTH = 28;
const RAIL_INSET = 12;

/**
 * The message scrubber on the conversation's right edge: a tick per message the user sent.
 * Dragging flies through the thread, moving the list in proportion between two messages; lifting
 * the finger lands on the nearest one, and a tap jumps to the message under it. The touch version
 * of the desktop's held Cmd+Opt+Up/Down.
 */
export function MessageScrubber(props: {
  readonly messages: ReadonlyArray<ScrubberMessage>;
  readonly listRef: RefObject<LegendListRef | null>;
  readonly top: number;
  readonly bottom: number;
  /** Space above the content the list keeps clear, so a landed message is not under the header. */
  readonly contentTopInset: number;
}) {
  const gt = useGT();
  const [railHeight, setRailHeight] = useState(0);
  const [active, setActive] = useState<{ index: number; dragging: boolean } | null>(null);
  const scrub = useRef<{ startY: number; dragging: boolean; lastIndex: number } | null>(null);
  const { messages } = props;
  if (messages.length < SCRUBBER_MIN_MESSAGES) return null;

  const fractionAt = (locationY: number) =>
    scrubberFractionalIndex({
      pointerY: locationY,
      railTop: RAIL_INSET,
      railHeight: Math.max(0, railHeight - RAIL_INSET * 2),
      count: messages.length,
    });
  const flyTo = (fractional: number) => {
    const list = props.listRef.current;
    if (!list) return;
    const state = list.getState();
    const positions = messages.map((message) => state.positionAtIndex(message.rowIndex));
    const offset = scrubberScrollOffset(fractional, positions);
    if (offset === null) return;
    void list.scrollToOffset({
      offset: Math.max(0, offset - props.contentTopInset),
      animated: false,
    });
  };
  const land = (index: number, instant: boolean) => {
    const message = messages[index];
    const list = props.listRef.current;
    if (!message || !list) return;
    void list.scrollToIndex({ index: message.rowIndex, viewPosition: 0, animated: !instant });
  };

  const onGrant = (event: GestureResponderEvent) => {
    const { locationY } = event.nativeEvent;
    const index = nearestScrubberIndex(fractionAt(locationY), messages.length);
    scrub.current = { startY: locationY, dragging: false, lastIndex: index };
    setActive({ index, dragging: false });
    void Haptics.selectionAsync();
  };
  const onMove = (event: GestureResponderEvent) => {
    const current = scrub.current;
    if (!current) return;
    const { locationY } = event.nativeEvent;
    if (!current.dragging && Math.abs(locationY - current.startY) <= SCRUBBER_DRAG_THRESHOLD_PX) {
      return;
    }
    current.dragging = true;
    const fractional = fractionAt(locationY);
    flyTo(fractional);
    const index = nearestScrubberIndex(fractional, messages.length);
    if (index !== current.lastIndex) {
      current.lastIndex = index;
      void Haptics.selectionAsync();
    }
    setActive({ index, dragging: true });
  };
  const onRelease = (event: GestureResponderEvent) => {
    const current = scrub.current;
    scrub.current = null;
    setActive(null);
    if (!current) return;
    land(
      nearestScrubberIndex(fractionAt(event.nativeEvent.locationY), messages.length),
      current.dragging,
    );
  };
  const onTerminate = () => {
    scrub.current = null;
    setActive(null);
  };

  const activeMessage = active === null ? null : (messages[active.index] ?? null);
  const trackHeight = Math.max(0, railHeight - RAIL_INSET * 2);
  return (
    <View
      pointerEvents="box-none"
      style={{ position: "absolute", top: props.top, bottom: props.bottom, right: 0, left: 0 }}
    >
      {activeMessage !== null && activeMessage.text.length > 0 ? (
        <View
          pointerEvents="none"
          className="absolute max-w-64 rounded-xl border border-border bg-card px-3 py-2"
          style={{
            right: RAIL_WIDTH + 8,
            top: Math.max(
              0,
              RAIL_INSET +
                (scrubberTickTopPercent(active!.index, messages.length) / 100) * trackHeight -
                20,
            ),
          }}
        >
          <Text numberOfLines={2} className="text-xs text-foreground">
            {activeMessage.text}
          </Text>
        </View>
      ) : null}
      <View
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={gt("Message scrubber")}
        accessibilityValue={{
          min: 1,
          max: messages.length,
          now: (active?.index ?? messages.length - 1) + 1,
        }}
        accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
        onAccessibilityAction={(event) => {
          const from = active?.index ?? messages.length - 1;
          const to = event.nativeEvent.actionName === "increment" ? from + 1 : from - 1;
          land(Math.min(Math.max(to, 0), messages.length - 1), false);
        }}
        hitSlop={{ left: 16 }}
        onLayout={(event) => setRailHeight(event.nativeEvent.layout.height)}
        onStartShouldSetResponder={() => true}
        onMoveShouldSetResponder={() => true}
        onResponderTerminationRequest={() => false}
        onResponderGrant={onGrant}
        onResponderMove={onMove}
        onResponderRelease={onRelease}
        onResponderTerminate={onTerminate}
        style={{ position: "absolute", top: 0, bottom: 0, right: 0, width: RAIL_WIDTH }}
      >
        <View
          pointerEvents="none"
          className={cn(
            "absolute right-1.5 w-0.5 rounded-full bg-border",
            active === null ? "opacity-60" : "opacity-100",
          )}
          style={{ top: RAIL_INSET, bottom: RAIL_INSET }}
        />
        {messages.map((message, index) => {
          const highlighted = index === (active?.index ?? -1);
          return (
            <View
              key={message.id}
              pointerEvents="none"
              className={cn(
                "absolute h-0.5 rounded-full",
                highlighted
                  ? "w-3.5 bg-foreground"
                  : message.starred
                    ? "w-3 bg-warning"
                    : "w-2.5 bg-foreground-muted",
              )}
              style={{
                right: 3,
                top:
                  RAIL_INSET + (scrubberTickTopPercent(index, messages.length) / 100) * trackHeight,
              }}
            />
          );
        })}
      </View>
    </View>
  );
}
