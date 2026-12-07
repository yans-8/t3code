import type { LegendListRef } from "@legendapp/list/react-native";
import * as Haptics from "../../lib/appHaptics";
import {
  createContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentRef,
  type ReactNode,
  type RefObject,
} from "react";
import { View, type LayoutChangeEvent } from "react-native";
import { GestureDetector, usePanGesture, type NativeGesture } from "react-native-gesture-handler";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  type SharedValue,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import { useStableCallback } from "../../lib/useStableCallback";
import type {
  HomeThreadListItem,
  ThreadListFolderListItem,
} from "../personal/folders/threadListFolders";
import type { ThreadDragSection } from "../threads/threadOrder";

import {
  radialTargets,
  hitRadialAction,
  RADIAL_DRAG_CLEARANCE,
  type Point,
  type Bounds,
} from "./threadRadialGeometry";

export type ThreadListDragSource = Extract<HomeThreadListItem, { type: "v2-thread" }>;
type DragSource = ThreadListDragSource | ThreadListFolderListItem;
export type ThreadListDockSection = ThreadDragSection | "archive";
export type ThreadListDrop = {
  section: ThreadListDockSection | "folder";
  row?: HomeThreadListItem;
  placement: "before" | "after";
};

export type RadialAction = { key: string; label: string; run: () => void };
const radialIcons: Record<string, AppSymbolName> = {
  pin: "pin",
  unpin: "pin.slash",
  move: "folder",
  rename: "square.and.pencil",
  more: "ellipsis",
};
export const RadialActionsContext = createContext<{
  current: readonly RadialAction[];
} | null>(null);

const EDGE = 64;
const LIFT_SPRING = { damping: 20, stiffness: 320, mass: 0.7 };

type Target = { drop: ThreadListDrop; top: number; height: number; key: string };
type Drag = {
  source: DragSource;
  origin: Point;
  point: Point;
  bounds?: Bounds;
  actions: readonly RadialAction[];
  insets: { top: number; bottom: number };
  radialLayout?: ReturnType<typeof radialTargets<RadialAction>>;
};

function radialTarget(current: Drag): RadialAction | null {
  return current.bounds
    ? hitRadialAction(
        current.origin,
        current.point,
        current.bounds,
        current.actions,
        current.insets,
        current.radialLayout,
      )
    : null;
}

export interface TargetKeyStore {
  readonly get: () => string | null;
  readonly subscribe: (listener: () => void) => () => void;
}

function createTargetKeyStore() {
  let value: string | null = null;
  const listeners = new Set<() => void>();
  return {
    store: {
      get: () => value,
      subscribe: (listener: () => void) => {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
    } satisfies TargetKeyStore,
    publish: (next: string | null) => {
      if (next === value) return;
      value = next;
      for (const listener of listeners) listener();
    },
  };
}

export interface DragOutlineSharedValues {
  readonly top: SharedValue<number>;
  readonly height: SharedValue<number>;
  readonly mode: SharedValue<0 | 1>;
  readonly visible: SharedValue<boolean>;
}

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
  canReorderActive?: boolean;
  topInset: number;
  bottomInset: number;
  canDrop: (source: ThreadListDragSource, drop: ThreadListDrop) => boolean;
  onDrop: (source: ThreadListDragSource, drop: ThreadListDrop) => Promise<void>;
  onReorderFolder: (fromId: string, toId: string, placement: "before" | "after") => Promise<void>;
  onLift: () => void;
}) {
  const viewport = useRef<ComponentRef<typeof View>>(null);
  const cachedBounds = useRef<Bounds | null>(null);
  const headerHeight = useRef(0);
  const drag = useRef<Drag | null>(null);
  const frame = useRef<number | null>(null);
  const saving = useRef(false);
  const [lifted, setLifted] = useState<Drag | null>(null);
  const fingerY = useSharedValue(0);
  const viewportY = useSharedValue(0);
  const outlineTop = useSharedValue(0);
  const outlineHeight = useSharedValue(0);
  const outlineMode = useSharedValue<0 | 1>(0);
  const outlineVisible = useSharedValue(false);
  const hitTestFrame = useRef<number | null>(null);
  const lastTargetSignature = useRef<string | null>(null);
  const [targetChannel] = useState(createTargetKeyStore);
  const outline = useMemo<DragOutlineSharedValues>(
    () => ({
      top: outlineTop,
      height: outlineHeight,
      mode: outlineMode,
      visible: outlineVisible,
    }),
    [outlineHeight, outlineMode, outlineTop, outlineVisible],
  );
  const publishTargetKey = targetChannel.publish;
  const targetKeyStore = targetChannel.store;

  const cancelFrame = useStableCallback(() => {
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = null;
    if (hitTestFrame.current !== null) cancelAnimationFrame(hitTestFrame.current);
    hitTestFrame.current = null;
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancel native drag scrolling when the list unmounts
  useEffect(() => cancelFrame, [cancelFrame]);

  const measureViewport = useStableCallback(() => {
    viewport.current?.measureInWindow((x, y, width, height) => {
      if (width <= 0 || height <= 0) return;
      cachedBounds.current = { x, y, width, height };
      viewportY.set(y);
    });
  });

  const resolveTarget = (current: Drag): Target | null => {
    const bounds = current.bounds;
    const list = input.list.current?.getState();
    if (!input.enabled || !bounds || !list) return null;
    const x = current.point.x - bounds.x;
    const y = current.point.y - bounds.y;
    if (radialTarget(current)) return null;
    if (
      current.actions.length &&
      Math.hypot(current.point.x - current.origin.x, current.point.y - current.origin.y) <
        RADIAL_DRAG_CLEARANCE
    )
      return null;
    if (
      x < 0 ||
      x >= bounds.width ||
      y < input.topInset ||
      y >= bounds.height - (current.source.type === "personal-folder" ? input.bottomInset : 0)
    )
      return null;
    if (Math.hypot(current.point.x - current.origin.x, current.point.y - current.origin.y) < 10)
      return null;

    const sourceIndex = list.indexByKey(current.source.key);
    const source: HomeThreadListItem | undefined =
      sourceIndex === undefined ? undefined : list.data[sourceIndex];
    if (
      source === undefined ||
      source.type !== current.source.type ||
      (source.type === "v2-thread" &&
        current.source.type === "v2-thread" &&
        (threadListDragSection(source) !== threadListDragSection(current.source) ||
          source.folderId !== current.source.folderId))
    )
      return null;

    const contentY = y + list.scroll - headerHeight.current;
    for (let index = Math.max(0, list.startBuffered); index <= list.endBuffered; index++) {
      const row: HomeThreadListItem | undefined = list.data[index];
      if (!row) continue;
      const top = list.positionAtIndex(index);
      const height = list.sizeAtIndex(index);
      if (!(contentY >= top && contentY < top + height)) continue;
      const section = rowSection(row);
      if (row.key === source.key || !section) return null;
      if (
        current.actions.length &&
        section !== "folder" &&
        section !== "active" &&
        section !== "pinned"
      )
        return null;
      const placement = contentY < top + height / 2 ? "before" : "after";
      const drop = { section, row, placement } as const;
      const canDrop =
        source.type === "personal-folder"
          ? row.type === "personal-folder"
          : input.canDrop(source, drop);
      return canDrop
        ? { drop, key: row.key, top: top - list.scroll + headerHeight.current, height }
        : null;
    }
    return null;
  };

  const paint = (current: Drag) => {
    if (!current.bounds) return;
    const target = resolveTarget(current);
    const key = radialTarget(current)?.key ?? target?.key ?? null;
    publishTargetKey(key);

    let insertion = false;
    if (target?.drop.row) {
      const { section, row } = target.drop;
      insertion =
        current.source.type === "personal-folder" ||
        (row.type === "v2-thread" &&
          (section === "pinned" ||
            (section === "active" && input.canReorderActive !== false && target.height > 0)));
    }

    const signature = target
      ? insertion
        ? `${target.key}:${target.drop.placement}`
        : target.key
      : key;
    if (signature !== lastTargetSignature.current) {
      lastTargetSignature.current = signature;
      if (signature !== null) void Haptics.selectionAsync();
    }

    if (target?.drop.row) {
      const top =
        target.top + (insertion && target.drop.placement === "after" ? target.height - 2 : 0);
      outlineTop.set(top);
      outlineHeight.set(insertion ? 2 : target.height);
      outlineMode.set(insertion ? 1 : 0);
      outlineVisible.set(true);
    } else {
      outlineVisible.set(false);
    }
  };

  const edgeSpeed = (current: Drag) => {
    if (
      !current.bounds ||
      !input.enabled ||
      radialTarget(current) ||
      (current.actions.length &&
        Math.hypot(current.point.x - current.origin.x, current.point.y - current.origin.y) <
          RADIAL_DRAG_CLEARANCE)
    )
      return 0;
    const { x, y, width, height } = current.bounds;
    if (current.point.x < x || current.point.x > x + width) return 0;

    const top = current.point.y - y - input.topInset;
    const bottom = y + height - input.bottomInset - current.point.y;
    if (top < EDGE) {
      const n = top <= 0 ? 1 : (EDGE - top) / EDGE;
      return -(n * n);
    }
    if (bottom < EDGE && (bottom >= 0 || current.actions.length === 0)) {
      const n = bottom <= 0 ? 1 : (EDGE - bottom) / EDGE;
      return n * n;
    }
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

  const start = useStableCallback(
    (source: DragSource, point: Point, actions: readonly RadialAction[] = []) => {
      if (drag.current || saving.current || !input.enabled) return;
      const cached = cachedBounds.current;
      const current: Drag = {
        source,
        origin: point,
        point,
        ...(cached ? { bounds: cached } : {}),
        actions,
        insets: { top: input.topInset, bottom: input.bottomInset },
      };
      drag.current = current;
      let didActivate = false;
      const activate = (bounds: Bounds) => {
        current.bounds = bounds;
        current.radialLayout = radialTargets(
          current.origin,
          bounds,
          current.actions,
          current.insets,
        );
        viewportY.set(bounds.y);
        if (!didActivate) {
          didActivate = true;
          input.onLift();
          void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
          paint(current);
          setLifted(current);
        } else {
          paint(current);
        }
        if (current.point !== current.origin) scrollEdge(current);
      };
      if (cached) activate(cached);
      viewport.current?.measureInWindow((x, y, width, height) => {
        if (width <= 0 || height <= 0) return;
        const measured = { x, y, width, height };
        cachedBounds.current = measured;
        if (drag.current !== current) return;
        activate(measured);
      });
    },
  );

  const refresh = useStableCallback(() => {
    if (!drag.current || hitTestFrame.current !== null) return;
    hitTestFrame.current = requestAnimationFrame(() => {
      hitTestFrame.current = null;
      if (drag.current) paint(drag.current);
    });
  });

  const update = useStableCallback((key: string, point: Point) => {
    const current = drag.current;
    if (current?.source.key !== key) return;
    current.point = point;
    refresh();
    scrollEdge(current);
  });

  const finish = useStableCallback((key: string, point: Point, canceled: boolean) => {
    const current = drag.current;
    if (current?.source.key !== key) return;
    current.point = point;
    const action = canceled || !input.enabled ? null : radialTarget(current);
    const target = canceled || action ? null : resolveTarget(current);
    drag.current = null;
    cancelFrame();
    setLifted(null);
    lastTargetSignature.current = null;
    publishTargetKey(null);
    outlineVisible.set(false);
    if (action) {
      void Haptics.selectionAsync();
      action.run();
    } else if (target) {
      const { source } = current;
      const { drop } = target;
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Soft);
      saving.current = true;
      const save =
        source.type === "v2-thread"
          ? input.onDrop(source, drop)
          : drop.row?.type === "personal-folder"
            ? input.onReorderFolder(source.folder.id, drop.row.folder.id, drop.placement)
            : Promise.resolve();
      void save.finally(() => {
        saving.current = false;
      });
    }
  });

  const measureHeader = (event: LayoutChangeEvent) => {
    headerHeight.current = event.nativeEvent.layout.height;
  };
  return {
    viewport,
    measureViewport,
    measureHeader,
    lifted,
    targetKeyStore,
    fingerY,
    viewportY,
    outline,
    start,
    update,
    refresh,
    finish,
  };
}

export function ThreadListDragRow(props: {
  item: DragSource;
  scrollGesture: NativeGesture;
  lifted: boolean;
  fingerY: SharedValue<number>;
  onStart: (item: DragSource, point: Point, actions: readonly RadialAction[]) => void;
  onUpdate: (key: string, point: Point) => void;
  onFinish: (key: string, point: Point, canceled: boolean) => void;
  children: ReactNode;
}) {
  const { fingerY, onStart, onUpdate, onFinish, item } = props;
  const actions = useRef<readonly RadialAction[]>([]);
  const start = useStableCallback((x: number, y: number) =>
    onStart(item, { x, y }, actions.current),
  );
  const update = useStableCallback((x: number, y: number) => onUpdate(item.key, { x, y }));
  const finish = useStableCallback((x: number, y: number, canceled: boolean) =>
    onFinish(item.key, { x, y }, canceled),
  );
  const gesture = usePanGesture({
    activateAfterLongPress: 325,
    maxPointers: 1,
    block: props.scrollGesture,
    onActivate: (event) => {
      "worklet";
      fingerY.set(event.absoluteY);
      scheduleOnRN(start, event.absoluteX, event.absoluteY);
    },
    onUpdate: (event) => {
      "worklet";
      fingerY.set(event.absoluteY);
      scheduleOnRN(update, event.absoluteX, event.absoluteY);
    },
    onDeactivate: (event) => {
      "worklet";
      scheduleOnRN(finish, event.absoluteX, event.absoluteY, event.canceled);
    },
  });
  return (
    <GestureDetector gesture={gesture}>
      <View collapsable={false} style={{ opacity: props.lifted ? 0.25 : 1 }}>
        <RadialActionsContext.Provider value={actions}>
          {props.children}
        </RadialActionsContext.Provider>
      </View>
    </GestureDetector>
  );
}

export function ThreadListDragOverlay(props: {
  title: string;
  actions: readonly RadialAction[];
  bottomInset: number;
  targetKeyStore: TargetKeyStore;
  fingerY: SharedValue<number>;
  viewportY: SharedValue<number>;
  topInset: number;
  outline: DragOutlineSharedValues;
  origin: Point;
  bounds?: Bounds;
}) {
  const targetKey = useSyncExternalStore(props.targetKeyStore.subscribe, props.targetKeyStore.get);
  const { fingerY, viewportY, topInset, outline } = props;
  const liftScale = useSharedValue(1);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- springs the lifted preview card slightly up on mount for tactile drag feedback
  useEffect(() => {
    liftScale.set(withSpring(1.03, LIFT_SPRING));
  }, [liftScale]);

  const previewStyle = useAnimatedStyle(() => ({
    transform: [
      { translateY: Math.max(topInset, fingerY.get() - viewportY.get() - 54) },
      { scale: liftScale.get() },
    ],
  }));
  const insertionStyle = useAnimatedStyle(() => ({
    opacity: outline.visible.get() && outline.mode.get() === 1 ? 1 : 0,
    transform: [{ translateY: outline.top.get() }],
  }));
  const boxStyle = useAnimatedStyle(() => ({
    opacity: outline.visible.get() && outline.mode.get() === 0 ? 1 : 0,
    transform: [{ translateY: outline.top.get() }],
    height: outline.height.get(),
  }));

  return (
    <View
      pointerEvents="none"
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
      className="absolute inset-0"
    >
      <Animated.View
        className="absolute left-3 right-3 top-0 rounded-lg border border-primary/40 bg-primary/10"
        style={boxStyle}
      />
      <Animated.View
        className="absolute left-3 right-3 top-0 h-0.5 rounded-full bg-primary"
        style={insertionStyle}
      />
      {props.bounds && props.actions.length
        ? radialTargets(props.origin, props.bounds, props.actions, {
            top: props.topInset,
            bottom: props.bottomInset,
          }).map((target) => (
            <View
              key={target.action.key}
              className={cn(
                "absolute items-center justify-center rounded-2xl border border-border bg-screen px-2",
                targetKey === target.action.key && "bg-primary border-primary",
              )}
              style={{
                left: target.x - target.width / 2,
                top: target.y - target.height / 2,
                width: target.width,
                height: target.height,
                shadowColor: "#000",
                shadowOpacity: 0.18,
                shadowRadius: 10,
                shadowOffset: { width: 0, height: 4 },
                elevation: 5,
              }}
            >
              {target.height >= 60 ? (
                <SymbolView
                  name={radialIcons[target.action.key] ?? "ellipsis"}
                  size={23}
                  weight="semibold"
                  tintColorClassName={
                    targetKey === target.action.key
                      ? "accent-primary-foreground"
                      : "accent-foreground"
                  }
                  style={{ marginBottom: 5 }}
                />
              ) : null}
              <Text
                numberOfLines={1}
                adjustsFontSizeToFit
                className={cn(
                  "text-sm font-t3-semibold",
                  targetKey === target.action.key ? "text-primary-foreground" : "text-foreground",
                )}
              >
                {target.action.label}
              </Text>
            </View>
          ))
        : null}
      {props.actions.length === 0 ? (
        <Animated.View
          className="absolute left-6 right-6 top-0 min-h-11 justify-center rounded-xl border border-border bg-screen px-3"
          style={[
            previewStyle,
            {
              shadowColor: "#000",
              shadowOpacity: 0.16,
              shadowRadius: 14,
              shadowOffset: { width: 0, height: 8 },
              elevation: 8,
            },
          ]}
        >
          <Text numberOfLines={1} className="text-sm font-t3-medium">
            {props.title}
          </Text>
        </Animated.View>
      ) : null}
    </View>
  );
}
