import type { LegendListRef } from "@legendapp/list/react-native";
import {
  nearestScrubberIndex,
  SCRUBBER_MIN_MESSAGES,
  scrubberFractionalIndex,
  scrubberScrollOffset,
  scrubberTickTopPercent,
} from "@t3tools/client-runtime/personal/message-scrubber";
import * as Haptics from "../../../lib/appHaptics";
import { useGT } from "gt-react-native";
import { useRef, useState, type RefObject } from "react";
import { View, type GestureResponderEvent } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { cn } from "../../../lib/cn";
import type { ScrubberMessage } from "./scrubberMessages";

const RAIL_WIDTH = 18;
const RAIL_INSET = 12;
const DRAG_CLAIM_THRESHOLD_PX = 6;
const MAX_DISPLAY_TICKS = 24;
const PREVIEW_BUBBLE_ESTIMATED_HEIGHT = 56;

function sampledTickIndices(
  messages: ReadonlyArray<ScrubberMessage>,
  activeIndex: number | null,
): number[] {
  const count = messages.length;
  if (count <= MAX_DISPLAY_TICKS) {
    return Array.from({ length: count }, (_, index) => index);
  }
  const indices = new Set<number>();
  for (let step = 0; step < MAX_DISPLAY_TICKS; step += 1) {
    indices.add(Math.round((step / (MAX_DISPLAY_TICKS - 1)) * (count - 1)));
  }
  for (let index = 0; index < count; index += 1) {
    if (messages[index]?.starred) indices.add(index);
  }
  if (activeIndex !== null && activeIndex >= 0 && activeIndex < count) {
    indices.add(activeIndex);
  }
  return [...indices].sort((a, b) => a - b);
}

/**
 * The message scrubber on the conversation's right edge: ticks for the user's messages.
 * Dragging flies through the thread, moving the list in proportion between two messages; lifting
 * the finger lands on the nearest one, and a tap on the narrow rail jumps directly.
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
  const scrub = useRef<{ lastIndex: number; dragging: boolean } | null>(null);
  const touchStart = useRef<{
    pageX: number;
    pageY: number;
    locationY: number;
    claimed: boolean;
  } | null>(null);
  const { messages } = props;
  if (messages.length < SCRUBBER_MIN_MESSAGES) return null;

  const fractionAt = (locationY: number) =>
    scrubberFractionalIndex({
      pointerY: locationY,
      railTop: RAIL_INSET,
      railHeight: Math.max(0, railHeight - RAIL_INSET * 2),
      count: messages.length,
    });
  const land = (index: number, instant: boolean) => {
    const message = messages[index];
    const list = props.listRef.current;
    if (!message || !list) return;
    void list.scrollToIndex({
      index: message.rowIndex,
      viewPosition: 0,
      viewOffset: props.contentTopInset,
      animated: !instant,
    });
  };
  const flyTo = (fractional: number, nearestIndex: number, indexChanged: boolean) => {
    const list = props.listRef.current;
    if (!list) return;
    const state = list.getState();
    const last = messages.length - 1;
    const lower = Math.min(last, Math.max(0, Math.floor(fractional)));
    const upper = Math.min(lower + 1, last);
    const from = state.positionAtIndex(messages[lower]!.rowIndex);
    const to = state.positionAtIndex(messages[upper]!.rowIndex);
    if (
      typeof from !== "number" ||
      !Number.isFinite(from) ||
      typeof to !== "number" ||
      !Number.isFinite(to)
    ) {
      if (indexChanged) land(nearestIndex, true);
      return;
    }
    const offset = scrubberScrollOffset(
      lower === upper ? 0 : fractional - lower,
      lower === upper ? [from] : [from, to],
    );
    if (offset === null) return;
    void list.scrollToOffset({
      offset: Math.max(0, offset - props.contentTopInset),
      animated: false,
    });
  };

  const onTouchStart = (event: GestureResponderEvent) => {
    const { pageX, pageY, locationY } = event.nativeEvent;
    touchStart.current = { pageX, pageY, locationY, claimed: false };
  };
  const onTouchEnd = (event: GestureResponderEvent) => {
    const start = touchStart.current;
    touchStart.current = null;
    if (!start || start.claimed) return;
    const { pageX, pageY, locationY } = event.nativeEvent;
    if (Math.hypot(pageX - start.pageX, pageY - start.pageY) > DRAG_CLAIM_THRESHOLD_PX) return;
    const index = nearestScrubberIndex(fractionAt(locationY), messages.length);
    void Haptics.selectionAsync();
    land(index, false);
  };
  const onTouchCancel = () => {
    touchStart.current = null;
  };
  const shouldClaimOnMove = (event: GestureResponderEvent) => {
    const start = touchStart.current;
    if (!start) return false;
    const dy = Math.abs(event.nativeEvent.pageY - start.pageY);
    const dx = Math.abs(event.nativeEvent.pageX - start.pageX);
    return dy > DRAG_CLAIM_THRESHOLD_PX && dy >= dx;
  };
  const onGrant = (event: GestureResponderEvent) => {
    if (touchStart.current) touchStart.current.claimed = true;
    const { locationY } = event.nativeEvent;
    const fractional = fractionAt(locationY);
    const index = nearestScrubberIndex(fractional, messages.length);
    scrub.current = { lastIndex: index, dragging: true };
    setActive({ index, dragging: true });
    void Haptics.selectionAsync();
    flyTo(fractional, index, true);
  };
  const onMove = (event: GestureResponderEvent) => {
    const current = scrub.current;
    if (!current) return;
    const { locationY } = event.nativeEvent;
    const fractional = fractionAt(locationY);
    const index = nearestScrubberIndex(fractional, messages.length);
    const indexChanged = index !== current.lastIndex;
    flyTo(fractional, index, indexChanged);
    if (indexChanged) {
      current.lastIndex = index;
      void Haptics.selectionAsync();
      setActive({ index, dragging: true });
    }
  };
  const onRelease = (event: GestureResponderEvent) => {
    const current = scrub.current;
    scrub.current = null;
    touchStart.current = null;
    setActive(null);
    if (!current) return;
    land(
      nearestScrubberIndex(fractionAt(event.nativeEvent.locationY), messages.length),
      current.dragging,
    );
  };
  const onTerminate = () => {
    scrub.current = null;
    touchStart.current = null;
    setActive(null);
  };

  const activeMessage = active === null ? null : (messages[active.index] ?? null);
  const trackHeight = Math.max(0, railHeight - RAIL_INSET * 2);
  const displayedIndices = sampledTickIndices(messages, active?.index ?? null);
  const bubbleTop =
    active === null
      ? 0
      : Math.min(
          Math.max(0, railHeight - PREVIEW_BUBBLE_ESTIMATED_HEIGHT),
          Math.max(
            0,
            RAIL_INSET +
              (scrubberTickTopPercent(active.index, messages.length) / 100) * trackHeight -
              20,
          ),
        );
  return (
    <View
      pointerEvents="box-none"
      style={{ position: "absolute", top: props.top, bottom: props.bottom, right: 0, left: 0 }}
    >
      {active !== null && activeMessage !== null ? (
        <View
          pointerEvents="none"
          className="absolute max-w-64 gap-0.5 rounded-xl border border-border bg-card px-3 py-2"
          style={{ right: RAIL_WIDTH + 8, top: bubbleTop }}
        >
          <Text className="font-t3-medium text-2xs tabular-nums text-foreground-muted">
            {`${active.index + 1} / ${messages.length}`}
          </Text>
          {activeMessage.text.length > 0 ? (
            <Text numberOfLines={2} className="text-xs text-foreground">
              {activeMessage.text}
            </Text>
          ) : null}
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
        onLayout={(event) => setRailHeight(event.nativeEvent.layout.height)}
        onTouchStart={onTouchStart}
        onTouchEnd={onTouchEnd}
        onTouchCancel={onTouchCancel}
        onStartShouldSetResponder={() => false}
        onMoveShouldSetResponder={shouldClaimOnMove}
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
        {displayedIndices.map((index) => {
          const message = messages[index]!;
          const highlighted = index === (active?.index ?? -1);
          return (
            <View
              key={message.id}
              pointerEvents="none"
              className={cn(
                "absolute h-0.5 rounded-full",
                highlighted
                  ? "w-3 bg-foreground"
                  : message.starred
                    ? "w-2.5 bg-warning-foreground"
                    : "w-2 bg-foreground-muted",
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
