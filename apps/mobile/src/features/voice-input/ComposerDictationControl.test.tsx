import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";
import type { VoiceInputState } from "@t3tools/client-runtime/voice-input";

type GestureCallbacks = {
  onBegin?: () => void;
  onTouchesDown?: (event: { handlerTag: number }) => void;
  onTouchesUp?: () => void;
  onUpdate?: (event: { translationX: number; translationY: number }) => void;
  onFinalize?: (event: { canceled: boolean }) => void;
};

const gesture = vi.hoisted(() => ({
  callbacks: null as GestureCallbacks | null,
  activate: vi.fn(),
}));

vi.mock("react-native", () => ({
  AccessibilityInfo: { sendAccessibilityEvent: vi.fn() },
  Linking: {},
  Platform: { OS: "ios" },
  View: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  Text: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
  Pressable: ({
    children,
    accessibilityLabel,
    disabled,
    onPress,
  }: {
    children?: ReactNode;
    accessibilityLabel?: string;
    disabled?: boolean;
    onPress: () => void;
  }) => (
    <button aria-label={accessibilityLabel} disabled={disabled} onClick={onPress}>
      {children}
    </button>
  ),
}));
vi.mock("react-native-gesture-handler", () => ({
  GestureDetector: ({ children }: { children?: ReactNode }) => children,
  GestureStateManager: { activate: gesture.activate },
  usePanGesture: (callbacks: GestureCallbacks) => {
    gesture.callbacks = callbacks;
    return callbacks;
  },
}));
vi.mock("react-native-reanimated", () => ({
  default: { View: ({ children }: { children?: ReactNode }) => <div>{children}</div> },
  Easing: { out: () => null, inOut: () => null, cubic: null },
  ReduceMotion: { System: "system" },
  runOnJS: (callback: () => void) => callback,
  useAnimatedStyle: () => null,
  withTiming: (value: unknown) => value,
  withSpring: (value: unknown) => value,
}));
vi.mock("react-native-worklets", () => ({ scheduleOnRN: (callback: () => void) => callback() }));
vi.mock("expo-haptics", () => ({
  ImpactFeedbackStyle: { Light: "light", Medium: "medium", Heavy: "heavy", Rigid: "rigid" },
  NotificationFeedbackType: { Warning: "warning" },
  impactAsync: vi.fn(),
  notificationAsync: vi.fn(),
}));
vi.mock("../../components/ui/AppActivityIndicator", () => ({ AppActivityIndicator: () => null }));
vi.mock("../../components/ui/AppText", () => ({ AppText: () => null }));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/useAndroidControlSizing", () => ({
  useAndroidControlSizing: () => ({ scale: 1 }),
}));

import {
  ComposerDictationPrimaryAction,
  ComposerDictationStartAction,
} from "./ComposerDictationControl";
import { installStrongPressHaptic } from "../../lib/appHaptics";
import { resolveVoiceComposerPresentation } from "./voiceInputPresentation";

const idle: VoiceInputState = { phase: "idle", error: null, errorAction: null };

it("starts on raw touch-down, without waiting for pan recognition or duplicating the start", () => {
  const root = createRoot(document.createElement("div"));
  const start = vi.fn();
  try {
    act(() =>
      root.render(
        <ComposerDictationStartAction
          isAvailable
          state={idle}
          onStart={start}
          onTouchRecordingStart={start}
          onCancel={() => {}}
        />,
      ),
    );
    act(() => gesture.callbacks?.onTouchesDown?.({ handlerTag: 12 }));
    expect(start).toHaveBeenCalledOnce();
    expect(gesture.activate).toHaveBeenCalledWith(12);
    act(() => gesture.callbacks?.onBegin?.());
    expect(start).toHaveBeenCalledOnce();
    act(() => {
      gesture.callbacks?.onTouchesUp?.();
      gesture.callbacks?.onFinalize?.({ canceled: false });
    });
  } finally {
    act(() => root.unmount());
  }
});

it("gives strong feedback on touch-down before requesting recording", () => {
  const root = createRoot(document.createElement("div"));
  const impact = vi.fn(async () => {});
  const dispose = installStrongPressHaptic(impact);
  const start = vi.fn(() => expect(impact).toHaveBeenCalledOnce());
  try {
    act(() =>
      root.render(
        <ComposerDictationStartAction
          isAvailable
          strongStartHaptic
          state={idle}
          onStart={start}
          onTouchRecordingStart={start}
          onCancel={() => {}}
        />,
      ),
    );
    act(() => gesture.callbacks?.onTouchesDown?.({ handlerTag: 12 }));
    act(() => gesture.callbacks?.onBegin?.());
    expect(start).toHaveBeenCalledOnce();
    expect(impact).toHaveBeenCalledOnce();
  } finally {
    act(() => root.unmount());
    dispose();
  }
});

it("finishes a tap before pan activation and accepts a second tap while the recorder prepares", () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div");
  const root = createRoot(container);
  const start = vi.fn();
  const tapRelease = vi.fn();
  const cancel = vi.fn();
  const stop = vi.fn();

  try {
    act(() =>
      root.render(
        <ComposerDictationStartAction
          isAvailable
          state={idle}
          onStart={start}
          onTouchRecordingStart={start}
          onTapRelease={tapRelease}
          onCancel={cancel}
        />,
      ),
    );
    act(() => {
      gesture.callbacks?.onBegin?.();
      gesture.callbacks?.onTouchesUp?.();
      // A pan that never activates only gets onFinalize.
      gesture.callbacks?.onFinalize?.({ canceled: true });
    });
    expect(start).toHaveBeenCalledOnce();
    expect(tapRelease).toHaveBeenCalledOnce();
    expect(cancel).not.toHaveBeenCalled();

    const preparing: VoiceInputState = { ...idle, phase: "preparing" };
    act(() =>
      root.render(
        <ComposerDictationPrimaryAction
          isAvailable
          keepAsDraft
          state={preparing}
          presentation={resolveVoiceComposerPresentation(preparing, 0)}
          onStart={start}
          onCancel={cancel}
          onConfirm={stop}
        />,
      ),
    );
    act(() =>
      container.querySelector<HTMLButtonElement>('button[aria-label="Keep as draft"]')?.click(),
    );
    expect(stop).toHaveBeenCalledOnce();
  } finally {
    act(() => root.unmount());
  }
});

it.each([
  { name: "held release", translationX: 0, sends: true },
  { name: "swipe left", translationX: -80, sends: false },
])("handles $name exactly once", ({ translationX, sends }) => {
  const root = createRoot(document.createElement("div"));
  const onHoldRelease = vi.fn();
  const onHoldCancel = vi.fn();
  vi.useFakeTimers();
  try {
    act(() =>
      root.render(
        <ComposerDictationStartAction
          isAvailable
          state={idle}
          onStart={() => {}}
          onTouchRecordingStart={() => {}}
          onHoldRelease={onHoldRelease}
          onHoldCancel={onHoldCancel}
          onCancel={onHoldCancel}
        />,
      ),
    );
    act(() => {
      gesture.callbacks?.onBegin?.();
      vi.runOnlyPendingTimers();
      gesture.callbacks?.onUpdate?.({ translationX, translationY: 0 });
      gesture.callbacks?.onTouchesUp?.();
      gesture.callbacks?.onFinalize?.({ canceled: false });
    });

    expect(onHoldRelease).toHaveBeenCalledTimes(sends ? 1 : 0);
    expect(onHoldCancel).toHaveBeenCalledTimes(sends ? 0 : 1);
  } finally {
    act(() => root.unmount());
    vi.useRealTimers();
  }
});

it.each([0, 80, 170, 600])("locks hands-free on an upward swipe after %i ms", (delay) => {
  const root = createRoot(document.createElement("div"));
  const onHoldLock = vi.fn();
  const onHoldRelease = vi.fn();
  const onHoldCancel = vi.fn();
  vi.useFakeTimers();
  try {
    act(() =>
      root.render(
        <ComposerDictationStartAction
          isAvailable
          state={idle}
          onStart={() => {}}
          onTouchRecordingStart={() => {}}
          onHoldLock={onHoldLock}
          onHoldRelease={onHoldRelease}
          onHoldCancel={onHoldCancel}
          onCancel={onHoldCancel}
        />,
      ),
    );
    act(() => {
      gesture.callbacks?.onTouchesDown?.({ handlerTag: 12 });
      vi.advanceTimersByTime(delay);
      gesture.callbacks?.onUpdate?.({ translationX: 0, translationY: -64 });
      expect(onHoldLock).toHaveBeenCalledOnce();
      gesture.callbacks?.onTouchesUp?.();
      gesture.callbacks?.onFinalize?.({ canceled: false });
    });

    expect(onHoldLock).toHaveBeenCalledOnce();
    expect(onHoldRelease).not.toHaveBeenCalled();
    expect(onHoldCancel).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
    vi.useRealTimers();
  }
});

it("keeps the locking touch from stopping recording, then accepts a separate stop tap", () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  const start = vi.fn();
  const lock = vi.fn();
  const stop = vi.fn();
  const send = vi.fn();
  const cancel = vi.fn();
  vi.useFakeTimers();
  const renderControl = (locked: boolean) => (
    <ComposerDictationStartAction
      isAvailable
      state={locked ? { ...idle, phase: "preparing" } : idle}
      onStart={start}
      onTouchRecordingStart={start}
      onHoldLock={lock}
      onHoldRelease={send}
      onHoldCancel={cancel}
      onStop={locked ? stop : undefined}
      onCancel={cancel}
    />
  );
  try {
    act(() => root.render(renderControl(false)));
    act(() => {
      gesture.callbacks?.onTouchesDown?.({ handlerTag: 12 });
      vi.advanceTimersByTime(180);
      gesture.callbacks?.onUpdate?.({ translationX: 0, translationY: -64 });
    });
    expect(lock).toHaveBeenCalledOnce();
    act(() => root.render(renderControl(true)));
    act(() => {
      gesture.callbacks?.onTouchesUp?.();
      gesture.callbacks?.onFinalize?.({ canceled: false });
      // The original Pressable may emit a press after the control has become Stop.
      container.querySelector("button")?.click();
    });
    expect(stop).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    expect(cancel).not.toHaveBeenCalled();
    // The next actual touch, even within the duplicate-press window, can stop.
    act(() => {
      gesture.callbacks?.onTouchesDown?.({ handlerTag: 12 });
      gesture.callbacks?.onBegin?.();
      gesture.callbacks?.onTouchesUp?.();
      gesture.callbacks?.onFinalize?.({ canceled: false });
      container.querySelector("button")?.click();
    });
    expect(stop).toHaveBeenCalledOnce();
    expect(start).toHaveBeenCalledOnce();
  } finally {
    act(() => root.unmount());
    vi.useRealTimers();
  }
});

it("keeps the microphone's own control in place for the stop-and-review tap", () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  const start = vi.fn();
  const stop = vi.fn();
  const tapRelease = vi.fn();
  const cancel = vi.fn();
  try {
    const renderControl = (recording: boolean) => (
      <ComposerDictationStartAction
        isAvailable
        state={recording ? { ...idle, phase: "recording" } : idle}
        onStart={start}
        onTouchRecordingStart={start}
        onTapRelease={tapRelease}
        onStop={recording ? stop : undefined}
        onCancel={cancel}
      />
    );
    act(() => root.render(renderControl(false)));
    const mic = container.querySelector<HTMLButtonElement>("button");
    act(() => {
      gesture.callbacks?.onBegin?.();
      gesture.callbacks?.onTouchesUp?.();
      gesture.callbacks?.onFinalize?.({ canceled: true });
    });
    act(() => root.render(renderControl(true)));
    expect(container.querySelector("button")).toBe(mic);
    expect(mic?.getAttribute("aria-label")).toBe("Finish dictation");
    act(() => {
      gesture.callbacks?.onTouchesDown?.({ handlerTag: 12 });
      gesture.callbacks?.onTouchesUp?.();
      gesture.callbacks?.onFinalize?.({ canceled: false });
      mic?.click();
    });
    expect(stop).toHaveBeenCalledOnce();
    expect(start).toHaveBeenCalledOnce();
    expect(tapRelease).toHaveBeenCalledOnce();
    expect(cancel).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
  }
});

it.each(["release", "lock", "tap"] as const)(
  "gives exactly one extra strong cue for %s",
  (action) => {
    const root = createRoot(document.createElement("div"));
    const impact = vi.fn(async () => {});
    const dispose = installStrongPressHaptic(impact);
    const onHoldRelease = vi.fn();
    const onHoldLock = vi.fn();
    const onTapRelease = vi.fn();
    vi.useFakeTimers();
    try {
      act(() =>
        root.render(
          <ComposerDictationStartAction
            isAvailable
            strongStartHaptic
            state={idle}
            onStart={() => {}}
            onTouchRecordingStart={() => {}}
            onHoldLock={onHoldLock}
            onHoldRelease={onHoldRelease}
            onTapRelease={onTapRelease}
            onCancel={() => {}}
          />,
        ),
      );
      act(() => {
        gesture.callbacks?.onTouchesDown?.({ handlerTag: 12 });
        if (action !== "tap") vi.runOnlyPendingTimers();
        if (action === "lock") {
          gesture.callbacks?.onUpdate?.({ translationX: 0, translationY: -64 });
          gesture.callbacks?.onUpdate?.({ translationX: 0, translationY: -80 });
        }
        gesture.callbacks?.onTouchesUp?.();
        gesture.callbacks?.onFinalize?.({ canceled: false });
      });
      expect(impact).toHaveBeenCalledTimes(2);
      expect(onHoldRelease).toHaveBeenCalledTimes(action === "release" ? 1 : 0);
      expect(onHoldLock).toHaveBeenCalledTimes(action === "lock" ? 1 : 0);
      expect(onTapRelease).toHaveBeenCalledTimes(action === "tap" ? 1 : 0);
    } finally {
      act(() => root.unmount());
      vi.useRealTimers();
      dispose();
    }
  },
);
