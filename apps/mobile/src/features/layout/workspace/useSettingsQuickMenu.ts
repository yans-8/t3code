import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import { useGT } from "gt-react-native";

import type { AppBarMenu } from "../../../components/ui/AppBar.types";
import { rootNavigationRef } from "../../../lib/rootNavigation";
import { preferMicrophoneKind, type MicrophoneEntry } from "../../../lib/microphonePriority";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../../state/preferences";
import { useAtomCommand } from "../../../state/use-atom-command";
import { useAppearancePreferences } from "../../settings/appearance/AppearancePreferencesProvider";
import { openSettings } from "../../settings/settings-navigation";
import { deviceMicrophoneOrder } from "../../voice-input/VoiceInputProvider";

/** Body sizes for S, M, L and XL; M is the app default (16 pt). */
export const QUICK_TEXT_SIZES = [
  { size: 14, label: "S" },
  { size: 16, label: "M" },
  { size: 18, label: "L" },
  { size: 20, label: "XL" },
] as const;

/** Which of the iPhone and Bluetooth microphones dictation tries first. */
export function preferredMicrophone(
  order: ReadonlyArray<MicrophoneEntry>,
): "builtIn" | "bluetooth" {
  const builtIn = order.findIndex((entry) => entry.kind === "builtIn");
  const bluetooth = order.findIndex((entry) => entry.kind === "bluetooth");
  return bluetooth !== -1 && (builtIn === -1 || bluetooth < builtIn) ? "bluetooth" : "builtIn";
}

/**
 * The long-press menu on Settings controls: the dictation microphone, text size, AirPods warm-up,
 * and Voice settings. Choices save the same preferences the Settings pages edit.
 */
export function useSettingsQuickMenu(): {
  readonly menu: string;
  readonly headerMenu: AppBarMenu;
  readonly microphone: "builtIn" | "bluetooth";
  readonly warm: boolean;
  readonly select: (id: string) => void;
} {
  const gt = useGT();
  const preferences = useAtomValue(mobilePreferencesAtom);
  const save = useAtomCommand(saveMobilePreferences);
  const { appearance, setBaseFontSize } = useAppearancePreferences();
  const loaded = AsyncResult.isSuccess(preferences) ? preferences.value : null;
  const current = preferredMicrophone(deviceMicrophoneOrder(loaded?.microphones));
  const warm = loaded?.warmBluetoothDictation === true;
  const select = (id: string) => {
    if (id === "mic:builtIn" || id === "mic:bluetooth") {
      const kind = id === "mic:builtIn" ? "builtIn" : "bluetooth";
      void save({
        transform: (stored) => ({
          microphones: preferMicrophoneKind(
            deviceMicrophoneOrder(stored.microphones),
            kind,
            kind === "builtIn" ? "bluetooth" : "builtIn",
          ),
        }),
      });
    } else if (id === "warm") {
      void save({ warmBluetoothDictation: !warm });
    } else if (id === "voice") {
      openSettings(rootNavigationRef, "SettingsVoice");
    } else if (id.startsWith("textSize:")) {
      const next = Number(id.slice("textSize:".length));
      if (Number.isFinite(next)) setBaseFontSize(next);
    }
  };
  const menu = JSON.stringify([
    {
      id: "microphone",
      title: gt`Dictation microphone`,
      displayInline: true,
      subactions: [
        {
          id: "mic:builtIn",
          title: gt`iPhone microphone`,
          image: "iphone",
          state: current === "builtIn" ? "on" : "off",
        },
        {
          id: "mic:bluetooth",
          title: gt`AirPods microphone`,
          image: "airpods",
          state: current === "bluetooth" ? "on" : "off",
        },
      ],
    },
    {
      id: "textSize",
      title: gt`Text size`,
      image: "textformat.size",
      subactions: QUICK_TEXT_SIZES.map((option) => ({
        id: `textSize:${option.size}`,
        title: option.label,
        state: appearance.baseFontSize === option.size ? "on" : "off",
      })),
    },
    {
      id: "more",
      title: "",
      displayInline: true,
      subactions: [
        {
          id: "warm",
          title: gt`Keep AirPods mic ready`,
          image: "waveform.badge.mic",
          state: warm ? "on" : "off",
        },
        { id: "voice", title: gt`Voice settings`, image: "waveform" },
      ],
    },
  ]);
  const headerMenu: AppBarMenu = {
    title: gt`Settings`,
    icon: "gearshape",
    items: [
      {
        id: "microphone",
        title: gt`Dictation microphone`,
        inline: true,
        items: [
          {
            id: "mic:builtIn",
            title: gt`iPhone microphone`,
            icon: "iphone",
            selected: current === "builtIn",
            onPress: () => select("mic:builtIn"),
          },
          {
            id: "mic:bluetooth",
            title: gt`AirPods microphone`,
            icon: "airpods",
            selected: current === "bluetooth",
            onPress: () => select("mic:bluetooth"),
          },
        ],
      },
      {
        id: "textSize",
        title: gt`Text size`,
        icon: "textformat.size",
        items: QUICK_TEXT_SIZES.map((option) => ({
          id: `textSize:${option.size}`,
          title: option.label,
          selected: appearance.baseFontSize === option.size,
          onPress: () => setBaseFontSize(option.size),
        })),
      },
      {
        id: "more",
        inline: true,
        items: [
          {
            id: "warm",
            title: gt`Keep AirPods mic ready`,
            icon: "waveform.badge.mic",
            selected: warm,
            onPress: () => select("warm"),
          },
          {
            id: "voice",
            title: gt`Voice settings`,
            icon: "waveform",
            onPress: () => select("voice"),
          },
        ],
      },
    ],
  };
  return { menu, headerMenu, microphone: current, warm, select };
}
