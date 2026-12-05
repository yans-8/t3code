import type { LegendListRef } from "@legendapp/list/react-native";
import {
  nearestScrubberIndex,
  scrubberFractionalIndex,
  scrubberScrollOffset,
  scrubberTickTopPercent,
} from "@t3tools/client-runtime/personal/message-scrubber";
import * as Haptics from "../../../lib/appHaptics";
import { useGT } from "gt-react-native";
import { useImperativeHandle, useRef, useState, type RefObject } from "react";
import { Animated, View, type GestureResponderEvent } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import type { ScrubberMessage } from "./scrubberMessages";

const RAIL_WIDTH = 20;
const RAIL_INSET = 12;
const DRAG_CLAIM_THRESHOLD_PX = 6;
const THUMB_HEIGHT = 32;
const THUMB_LINGER_MS = 900;
const PREVIEW_BUBBLE_ESTIMATED_HEIGHT = 56;

export interface MessageScrubberHandle {
  readonly update: (progress: number) => void;
  readonly show: () => void;
  readonly continueScrolling: () => void;
  readonly fade: () => void;
}

export function MessageScrubber({
  ref,
  reduceMotion,
  messages,
  listRef,
  top,
  bottom,
  contentTopInset,
}: {
  readonly ref: RefObject<MessageScrubberHandle | null>;
  readonly reduceMotion: boolean;
  readonly messages: ReadonlyArray<ScrubberMessage>;
  readonly listRef: RefObject<LegendListRef | null>;
  readonly top: number;
  readonly bottom: number;
  /** Space above the content the list keeps clear, so a landed message is not under the header. */
  readonly contentTopInset: number;
}) {
  const gt = useGT();
  const [railHeight, setRailHeight] = useState(0);
  const [active, setActive] = useState<number | null>(null);
  const scrub = useRef<number | null>(null);
  const touchStart = useRef<{
    pageX: number;
    pageY: number;
    claimed: boolean;
  } | null>(null);
  const [thumbOffset] = useState(() => new Animated.Value(0));
  const [thumbOpacity] = useState(() => new Animated.Value(0));
  const trackHeight = Math.max(0, railHeight - RAIL_INSET * 2);
  const thumbHeight = Math.min(THUMB_HEIGHT, trackHeight);
  const thumbTravel = trackHeight - thumbHeight;
  const visible = useRef(false);
  const progressRef = useRef(0);
  const show = () => {
    visible.current = true;
    thumbOffset.setValue(thumbTravel * progressRef.current);
    thumbOpacity.setValue(1);
  };
  const fade = () =>
    Animated.timing(thumbOpacity, {
      toValue: 0,
      delay: THUMB_LINGER_MS,
      duration: reduceMotion ? 0 : 180,
      isInteraction: false,
      useNativeDriver: true,
    }).start(({ finished }) => {
      if (finished) visible.current = false;
    });
  useImperativeHandle(ref, () => ({
    update: (progress) => {
      if (scrub.current === null && progress !== progressRef.current) {
        progressRef.current = progress;
        if (visible.current) thumbOffset.setValue(thumbTravel * progress);
      }
    },
    show,
    continueScrolling: () => {
      if (visible.current) show();
    },
    fade: () => {
      if (visible.current && scrub.current === null) fade();
    },
  }));

  const dragAt = (locationY: number) => {
    const progress = Math.min(1, Math.max(0, (locationY - RAIL_INSET) / (trackHeight || 1)));
    thumbOffset.setValue(thumbTravel * progress);
    if (messages.length < 2) {
      const list = listRef.current;
      if (list) {
        const { contentLength, scrollLength } = list.getState();
        void list.scrollToOffset({
          offset: progress * Math.max(0, contentLength - scrollLength),
          animated: false,
        });
      }
    }
  };

  const fractionAt = (locationY: number) =>
    scrubberFractionalIndex({
      pointerY: locationY,
      railTop: RAIL_INSET,
      railHeight: Math.max(0, railHeight - RAIL_INSET * 2),
      count: messages.length,
    });
  const land = (index: number, instant: boolean) => {
    const message = messages[index];
    const list = listRef.current;
    if (!message || !list) return;
    void list.scrollToIndex({
      index: message.rowIndex,
      viewPosition: 0,
      viewOffset: contentTopInset,
      animated: !instant,
    });
  };
  const flyTo = (fractional: number, nearestIndex: number, indexChanged: boolean) => {
    const list = listRef.current;
    if (!list || messages.length < 2) return;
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
      offset: Math.max(0, offset - contentTopInset),
      animated: false,
    });
  };

  const onTouchStart = (event: GestureResponderEvent) => {
    const { pageX, pageY } = event.nativeEvent;
    touchStart.current = { pageX, pageY, claimed: false };
  };
  const onTouchEnd = (event: GestureResponderEvent) => {
    const start = touchStart.current;
    touchStart.current = null;
    if (!start || start.claimed) return;
    const { pageX, pageY, locationY } = event.nativeEvent;
    if (Math.hypot(pageX - start.pageX, pageY - start.pageY) > DRAG_CLAIM_THRESHOLD_PX) return;
    const index = nearestScrubberIndex(fractionAt(locationY), messages.length);
    show();
    fade();
    void Haptics.selectionAsync();
    if (messages.length < 2) dragAt(locationY);
    else land(index, false);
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
    show();
    dragAt(locationY);
    const fractional = fractionAt(locationY);
    const index = nearestScrubberIndex(fractional, messages.length);
    scrub.current = index;
    setActive(index);
    void Haptics.selectionAsync();
    flyTo(fractional, index, true);
  };
  const onMove = (event: GestureResponderEvent) => {
    const current = scrub.current;
    if (current === null) return;
    const { locationY } = event.nativeEvent;
    dragAt(locationY);
    const fractional = fractionAt(locationY);
    const index = nearestScrubberIndex(fractional, messages.length);
    const indexChanged = index !== current;
    flyTo(fractional, index, indexChanged);
    if (indexChanged) {
      scrub.current = index;
      void Haptics.selectionAsync();
      setActive(index);
    }
  };
  const onRelease = (event: GestureResponderEvent) => {
    const current = scrub.current;
    scrub.current = null;
    touchStart.current = null;
    setActive(null);
    if (current === null) return;
    fade();
    if (messages.length < 2) return;
    land(nearestScrubberIndex(fractionAt(event.nativeEvent.locationY), messages.length), true);
  };
  const onTerminate = () => {
    scrub.current = null;
    touchStart.current = null;
    setActive(null);
    fade();
  };

  const activeMessage = active === null ? null : (messages[active] ?? null);
  const bubbleTop =
    active === null
      ? 0
      : Math.min(
          Math.max(0, railHeight - PREVIEW_BUBBLE_ESTIMATED_HEIGHT),
          Math.max(
            0,
            RAIL_INSET + (scrubberTickTopPercent(active, messages.length) / 100) * trackHeight - 20,
          ),
        );
  return (
    <View pointerEvents="box-none" style={{ position: "absolute", top, bottom, right: 0, left: 0 }}>
      {active !== null && activeMessage !== null ? (
        <View
          pointerEvents="none"
          className="absolute max-w-64 gap-0.5 rounded-xl border border-border bg-card px-3 py-2"
          style={{ right: RAIL_WIDTH + 8, top: bubbleTop }}
        >
          <Text className="font-t3-medium text-2xs tabular-nums text-foreground-muted">
            {`${active + 1} / ${messages.length}`}
          </Text>
          {activeMessage.text.length > 0 ? (
            <Text numberOfLines={2} className="text-xs text-foreground">
              {activeMessage.text}
            </Text>
          ) : null}
        </View>
      ) : null}
      <View
        accessible={messages.length > 1}
        accessibilityRole="adjustable"
        accessibilityLabel={gt("Message scrubber")}
        accessibilityValue={{
          min: 1,
          max: messages.length,
          now: (active ?? messages.length - 1) + 1,
        }}
        accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
        onAccessibilityAction={(event) => {
          const from = active ?? messages.length - 1;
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
          className="absolute right-[7px] w-px rounded-full bg-foreground opacity-15"
          style={{ top: RAIL_INSET, bottom: RAIL_INSET }}
        />
        <Animated.View
          pointerEvents="none"
          className="absolute rounded-full bg-foreground"
          style={{
            top: RAIL_INSET,
            height: thumbHeight,
            width: active === null ? 3 : 7,
            right: active === null ? 6 : 4,
            opacity: thumbOpacity.interpolate({
              inputRange: [0, 1],
              outputRange: [0, active === null ? 0.55 : 0.9],
            }),
            transform: [{ translateY: thumbOffset }],
          }}
        />
      </View>
    </View>
  );
}
