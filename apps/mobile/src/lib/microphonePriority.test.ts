import { describe, expect, it } from "vite-plus/test";

import {
  type MicrophoneEntry,
  microphoneEntryKey,
  preferMicrophoneKind,
  microphoneOrder,
  preferredMicrophoneInput,
  rememberMicrophones,
} from "./microphonePriority";

const iPhone = { uid: "Built-In Microphone", name: "iPhone Microphone", type: "MicrophoneBuiltIn" };
const airPods = { uid: "airpods", name: "Julius’s AirPods Pro", type: "BluetoothHFP" };
const bose = { uid: "bose", name: "Julius’s Bose QC", type: "BluetoothHFP" };
const civic = { uid: "civic", name: "Honda Civic", type: "BluetoothHFP" };
const carPlay = { uid: "carplay", name: "CarPlay", type: "CarAudio" };
const usb = { uid: "usb", name: "Shure MV7", type: "USBAudio" };

const keys = (order: ReadonlyArray<MicrophoneEntry>) => order.map(microphoneEntryKey);

describe("microphoneOrder", () => {
  it("keeps a saved order and files missing kinds after their devices", () => {
    const saved: MicrophoneEntry[] = [
      { kind: "builtIn" },
      { kind: "bluetooth", uid: "airpods", name: "AirPods" },
      { kind: "builtIn" },
    ];
    expect(keys(microphoneOrder(saved))).toEqual([
      "kind:wired",
      "kind:builtIn",
      "airpods",
      "kind:bluetooth",
      "kind:carPlay",
    ]);
    expect(keys(microphoneOrder([{ kind: "carPlay" }, ...saved], "android"))).toEqual([
      "kind:wired",
      "kind:builtIn",
      "airpods",
      "kind:bluetooth",
    ]);
  });
});

describe("rememberMicrophones", () => {
  it("lists a new device just above its kind and leaves built-in and CarPlay as kinds", () => {
    const order = microphoneOrder();
    expect(keys(rememberMicrophones(order, [iPhone, carPlay, airPods]))).toEqual([
      "kind:wired",
      "kind:builtIn",
      "airpods",
      "kind:bluetooth",
      "kind:carPlay",
    ]);
  });

  it("refreshes renamed devices and returns the same order when nothing changed", () => {
    const order = rememberMicrophones(microphoneOrder(), [airPods]);
    expect(rememberMicrophones(order, [airPods, iPhone])).toBe(order);

    const renamed = rememberMicrophones(order, [{ ...airPods, name: "AirPods Max" }]);
    expect(renamed.find((entry) => microphoneEntryKey(entry) === "airpods")).toEqual({
      kind: "bluetooth",
      uid: "airpods",
      name: "AirPods Max",
    });
  });
});

describe("preferredMicrophoneInput", () => {
  const order: MicrophoneEntry[] = [
    { kind: "builtIn" },
    { kind: "bluetooth", uid: "bose", name: bose.name },
    { kind: "wired" },
    { kind: "bluetooth" },
    { kind: "bluetooth", uid: "airpods", name: airPods.name },
    { kind: "carPlay" },
  ];

  it("ranks unlisted devices of a kind at that kind, ahead of a device listed below it", () => {
    expect(preferredMicrophoneInput([airPods, civic], order)).toBe(civic);
    expect(preferredMicrophoneInput([airPods, bose], order)).toBe(bose);
    expect(preferredMicrophoneInput([airPods, usb], order)).toBe(usb);
    expect(preferredMicrophoneInput([airPods, carPlay], order)).toBe(airPods);
    expect(preferredMicrophoneInput([airPods, iPhone], order)).toBe(iPhone);
    const headset = { uid: "android:7:headset", name: "Headset", type: "BluetoothSCO" };
    expect(preferredMicrophoneInput([headset, iPhone], microphoneOrder([], "android"))).toBe(
      iPhone,
    );
    expect(preferredMicrophoneInput([headset], microphoneOrder([], "android"))).toBe(headset);
  });
});

describe("preferMicrophoneKind", () => {
  const airpods = { kind: "bluetooth" as const, uid: "a", name: "AirPods" };
  const order = [
    { kind: "wired" as const },
    airpods,
    { kind: "bluetooth" as const },
    { kind: "builtIn" as const },
  ];

  it("moves the iPhone microphone above every Bluetooth entry", () => {
    expect(preferMicrophoneKind(order, "builtIn", "bluetooth")).toEqual([
      { kind: "wired" },
      { kind: "builtIn" },
      airpods,
      { kind: "bluetooth" },
    ]);
  });

  it("moves Bluetooth devices back above the iPhone, keeping their order", () => {
    const iphoneFirst = preferMicrophoneKind(order, "builtIn", "bluetooth");
    expect(preferMicrophoneKind(iphoneFirst, "bluetooth", "builtIn")).toEqual(order);
  });

  it("leaves an order that already prefers the kind unchanged", () => {
    expect(preferMicrophoneKind(order, "bluetooth", "builtIn")).toBe(order);
  });
});
