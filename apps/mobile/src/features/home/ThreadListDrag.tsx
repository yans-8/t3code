import type { LegendListRef } from "@legendapp/list/react-native";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import * as Haptics from "expo-haptics";
import { msg, useMessages } from "gt-react-native";
import {
  useEffect,
  useRef,
  useState,
  type ComponentRef,
  type ReactNode,
  type RefObject,
} from "react";
import { Animated, View, type LayoutChangeEvent } from "react-native";
import { GestureDetector, usePanGesture, type NativeGesture } from "react-native-gesture-handler";

import { AppText as Text } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import { useStableCallback } from "../../lib/useStableCallback";
import type { HomeThreadListItem } from "../personal/folders/threadListFolders";
import type { ThreadDragSection } from "../threads/threadOrder";

export type ThreadListDragSource = Extract<HomeThreadListItem, { type: "v2-thread" }>;
export type ThreadListDrop = {
  section: ThreadDragSection | "folder";
  row?: HomeThreadListItem;
  placement: "before" | "after";
};

const sectionLabels = {
  pinned: msg("Pinned", { $context: "thread list section" }),
  active: msg("Active", { $context: "thread list section" }),
  snoozed: msg("Snoozed", { $context: "thread list section" }),
  settled: msg("Settled", { $context: "thread list section" }),
};

const STRIP_HEIGHT = 44;
const STRIP_MARGIN = 12;
const EDGE = 44;

type Point = { x: number; y: number };
type Bounds = Point & { width: number; height: number };
type Target = { drop: ThreadListDrop; top: number; height: number; key: string };
type Drag = {
  source: ThreadListDragSource;
  origin: Point;
  point: Point;
  bounds?: Bounds;
  sections: ThreadDragSection[];
};

export function threadListDragSection(row: ThreadListDragSource): ThreadDragSection {
  if (row.item.pinned) return "pinned";
  if (row.item.snoozed) return "snoozed";
  return row.item.variant === "slim" ? "settled" : "active";
}

function rowSection(row: HomeThreadListItem): ThreadListDrop["section"] | null {
  switch (row.type) {
    case "personal-folder":
      return "folder";
    case "v2-settled-shelf":
      return "settled";
    case "v2-snoozed-shelf":
      return "snoozed";
    case "v2-thread":
      return row.folderId ? "folder" : threadListDragSection(row);
    default:
      return null;
  }
}

export function useThreadListDrag(input: {
  list: RefObject<LegendListRef | null>;
  enabled: boolean;
  topInset: number;
  bottomInset: number;
  canDrop: (source: ThreadListDragSource, drop: ThreadListDrop) => boolean;
  onDrop: (source: ThreadListDragSource, drop: ThreadListDrop) => Promise<void>;
  onLift: () => void;
}) {
  const viewport = useRef<ComponentRef<typeof View>>(null);
  const headerHeight = useRef(0);
  const drag = useRef<Drag | null>(null);
  const frame = useRef<number | null>(null);
  const saving = useRef(false);
  const [lifted, setLifted] = useState<Drag | null>(null);
  const [targetKey, setTargetKey] = useState<string | null>(null);
  const [cardY] = useState(() => new Animated.Value(0));
  const [outlineY] = useState(() => new Animated.Value(0));
  const [outlineHeight] = useState(() => new Animated.Value(0));

  const cancelFrame = () => {
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = null;
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancel native drag scrolling when the list unmounts
  useEffect(() => cancelFrame, [cancelFrame]);

  const resolveTarget = (current: Drag): Target | null => {
    const bounds = current.bounds;
    const list = input.list.current?.getState();
    if (!input.enabled || !bounds || !list) return null;
    const x = current.point.x - bounds.x;
    const y = current.point.y - bounds.y;
    if (x < 0 || x >= bounds.width || y < input.topInset || y >= bounds.height) return null;
    if (Math.hypot(current.point.x - current.origin.x, current.point.y - current.origin.y) < 10)
      return null;

    const sourceIndex = list.indexByKey(current.source.key);
    const source: HomeThreadListItem | undefined =
      sourceIndex === undefined ? undefined : list.data[sourceIndex];
    if (
      source?.type !== "v2-thread" ||
      threadListDragSection(source) !== threadListDragSection(current.source) ||
      source.folderId !== current.source.folderId
    )
      return null;

    const stripTop = bounds.height - input.bottomInset - STRIP_HEIGHT;
    if (y >= stripTop) {
      if (y >= stripTop + STRIP_HEIGHT || x < STRIP_MARGIN || x >= bounds.width - STRIP_MARGIN)
        return null;
      const segmentWidth = (bounds.width - 2 * STRIP_MARGIN) / current.sections.length;
      const section = current.sections[Math.floor((x - STRIP_MARGIN) / segmentWidth)];
      if (!section) return null;
      const drop: ThreadListDrop = { section, placement: "before" };
      return input.canDrop(source, drop)
        ? { drop, key: section, top: stripTop, height: STRIP_HEIGHT }
        : null;
    }

    const contentY = y + list.scroll - headerHeight.current;
    for (let index = Math.max(0, list.startBuffered); index <= list.endBuffered; index++) {
      const row: HomeThreadListItem | undefined = list.data[index];
      if (!row) continue;
      const top = list.positionAtIndex(index);
      const height = list.sizeAtIndex(index);
      if (!(contentY >= top && contentY < top + height)) continue;
      const section = rowSection(row);
      if (row.key === source.key || !section) return null;
      const placement = contentY < top + height / 2 ? "before" : "after";
      const drop = { section, row, placement } as const;
      return input.canDrop(source, drop)
        ? { drop, key: row.key, top: top - list.scroll + headerHeight.current, height }
        : null;
    }
    return null;
  };

  const paint = (current: Drag) => {
    if (!current.bounds) return;
    const y = current.point.y - current.bounds.y;
    cardY.setValue(Math.max(input.topInset, y - 58));
    const target = resolveTarget(current);
    setTargetKey(target?.key ?? null);
    if (target?.drop.row) {
      const { section, placement, row } = target.drop;
      const insertion =
        row.type === "v2-thread" &&
        (section === "pinned" ||
          (section === "active" &&
            threadListDragSection(current.source) === "active" &&
            current.source.folderId === undefined &&
            target.height > 0));
      outlineY.setValue(target.top + (insertion && placement === "after" ? target.height - 2 : 0));
      outlineHeight.setValue(insertion ? 2 : target.height);
    }
  };

  const edgeSpeed = (current: Drag) => {
    if (!current.bounds || !input.enabled) return 0;
    const { x, y, width, height } = current.bounds;
    if (current.point.x < x || current.point.x > x + width) return 0;
    const top = current.point.y - y - input.topInset;
    const bottom = y + height - input.bottomInset - STRIP_HEIGHT - current.point.y;
    if (top >= 0 && top < EDGE) return -(EDGE - top) / EDGE;
    if (bottom >= 0 && bottom < EDGE) return (EDGE - bottom) / EDGE;
    return 0;
  };

  const scrollEdge = (current: Drag) => {
    if (frame.current !== null || edgeSpeed(current) === 0) return;
    let last: number | undefined;
    let offset: number | undefined;
    const tick = (time: number) => {
      frame.current = null;
      const list = input.list.current;
      const state = list?.getState();
      const speed = edgeSpeed(current);
      if (drag.current !== current || !list || !state || speed === 0) return;
      const start = offset ?? state.scroll;
      const end = Math.max(-input.topInset, state.contentLength - state.scrollLength);
      offset = Math.min(
        end,
        Math.max(-input.topInset, start + speed * Math.min(time - (last ?? time - 16), 32) * 0.45),
      );
      if (offset === start) return;
      last = time;
      list.getNativeScrollRef()?.scrollTo({ y: offset, animated: false });
      frame.current = requestAnimationFrame(tick);
    };
    frame.current = requestAnimationFrame(tick);
  };

  const start = useStableCallback((source: ThreadListDragSource, point: Point) => {
    if (drag.current || saving.current || !input.enabled) return;
    const sections = (Object.keys(sectionLabels) as ThreadDragSection[]).filter((section) =>
      input.canDrop(source, { section, placement: "before" }),
    );
    const current: Drag = { source, origin: point, point, sections };
    drag.current = current;
    viewport.current?.measureInWindow((x, y, width, height) => {
      if (drag.current !== current || width <= 0 || height <= 0) return;
      current.bounds = { x, y, width, height };
      input.onLift();
      void Haptics.selectionAsync();
      paint(current);
      setLifted(current);
      if (current.point !== current.origin) scrollEdge(current);
    });
  });
  const update = useStableCallback((key: string, point: Point) => {
    const current = drag.current;
    if (current?.source.key !== key) return;
    current.point = point;
    paint(current);
    scrollEdge(current);
  });
  const refresh = useStableCallback(() => {
    if (drag.current) paint(drag.current);
  });
  const finish = useStableCallback((key: string, point: Point, canceled: boolean) => {
    const current = drag.current;
    if (current?.source.key !== key) return;
    current.point = point;
    const target = canceled ? null : resolveTarget(current);
    drag.current = null;
    cancelFrame();
    setLifted(null);
    setTargetKey(null);
    if (target) {
      saving.current = true;
      void input.onDrop(current.source, target.drop).finally(() => {
        saving.current = false;
      });
    }
  });

  const measureHeader = (event: LayoutChangeEvent) => {
    headerHeight.current = event.nativeEvent.layout.height;
  };
  return {
    viewport,
    measureHeader,
    lifted,
    targetKey,
    cardY,
    outlineY,
    outlineHeight,
    start,
    update,
    refresh,
    finish,
  };
}

export function ThreadListDragRow(props: {
  item: ThreadListDragSource;
  scrollGesture: NativeGesture;
  lifted: boolean;
  onStart: (item: ThreadListDragSource, point: Point) => void;
  onUpdate: (key: string, point: Point) => void;
  onFinish: (key: string, point: Point, canceled: boolean) => void;
  children: ReactNode;
}) {
  const gesture = usePanGesture({
    activateAfterLongPress: 325,
    maxPointers: 1,
    block: props.scrollGesture,
    runOnJS: true,
    onActivate: (event) => props.onStart(props.item, { x: event.absoluteX, y: event.absoluteY }),
    onUpdate: (event) => props.onUpdate(props.item.key, { x: event.absoluteX, y: event.absoluteY }),
    onDeactivate: (event) =>
      props.onFinish(props.item.key, { x: event.absoluteX, y: event.absoluteY }, event.canceled),
  });
  return (
    <GestureDetector gesture={gesture}>
      <View collapsable={false} style={{ opacity: props.lifted ? 0.25 : 1 }}>
        {props.children}
      </View>
    </GestureDetector>
  );
}

export function ThreadListDragOverlay(props: {
  thread: EnvironmentThreadShell;
  sections: readonly ThreadDragSection[];
  bottomInset: number;
  hasRowTarget: boolean;
  targetKey: string | null;
  cardY: Animated.Value;
  outlineY: Animated.Value;
  outlineHeight: Animated.Value;
}) {
  const m = useMessages();
  return (
    <View
      pointerEvents="none"
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
      className="absolute inset-0"
    >
      {props.hasRowTarget ? (
        <Animated.View
          className="absolute left-3 right-3 top-0 rounded-lg border-2 border-primary"
          style={{ height: props.outlineHeight, transform: [{ translateY: props.outlineY }] }}
        />
      ) : null}
      {props.sections.length ? (
        <View
          className="absolute flex-row rounded-xl border border-border bg-screen"
          style={{
            left: STRIP_MARGIN,
            right: STRIP_MARGIN,
            bottom: props.bottomInset,
            height: STRIP_HEIGHT,
          }}
        >
          {props.sections.map((section) => (
            <View
              key={section}
              className={cn(
                "flex-1 items-center justify-center rounded-xl px-1",
                props.targetKey === section && "bg-primary",
              )}
            >
              <Text
                numberOfLines={1}
                adjustsFontSizeToFit
                className={cn(
                  "text-xs font-t3-semibold",
                  props.targetKey === section ? "text-primary-foreground" : "text-foreground",
                )}
              >
                {m(sectionLabels[section])}
              </Text>
            </View>
          ))}
        </View>
      ) : null}
      <Animated.View
        className="absolute left-6 right-6 top-0 min-h-11 justify-center rounded-xl border border-border bg-screen px-3"
        style={{ transform: [{ translateY: props.cardY }] }}
      >
        <Text numberOfLines={1} className="text-sm font-t3-medium">
          {props.thread.title}
        </Text>
      </Animated.View>
    </View>
  );
}
