import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import { useGT } from "gt-react-native";

import { rootNavigationRef } from "../../../lib/rootNavigation";
import { preferMicrophoneKind, type MicrophoneEntry } from "../../../lib/microphonePriority";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../../state/preferences";
import { useAtomCommand } from "../../../state/use-atom-command";
import { openSettings } from "../../settings/settings-navigation";
import { deviceMicrophoneOrder } from "../../voice-input/VoiceInputProvider";

/** Which of the iPhone and Bluetooth microphones dictation tries first. */
export function preferredMicrophone(
  order: ReadonlyArray<MicrophoneEntry>,
): "builtIn" | "bluetooth" {
  const builtIn = order.findIndex((entry) => entry.kind === "builtIn");
  const bluetooth = order.findIndex((entry) => entry.kind === "bluetooth");
  return bluetooth !== -1 && (builtIn === -1 || bluetooth < builtIn) ? "bluetooth" : "builtIn";
}

/**
 * The long-press menu on the sidebar's Settings tab: the dictation microphone, AirPods warm-up,
 * and Voice settings. Choices save the same preferences the Voice page edits.
 */
export function useSettingsQuickMenu(): {
  readonly menu: string;
  readonly microphone: "builtIn" | "bluetooth";
  readonly warm: boolean;
  readonly select: (id: string) => void;
} {
  const gt = useGT();
  const preferences = useAtomValue(mobilePreferencesAtom);
  const save = useAtomCommand(saveMobilePreferences);
  const loaded = AsyncResult.isSuccess(preferences) ? preferences.value : null;
  const current = preferredMicrophone(deviceMicrophoneOrder(loaded?.microphones));
  const warm = loaded?.warmBluetoothDictation === true;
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
      id: "more",
      title: "",
      displayInline: true,
      subactions: [
        {
          id: "warm",
          title: gt`Keep AirPods mic ready`,
          image: "bolt.horizontal.circle",
          state: warm ? "on" : "off",
        },
        { id: "voice", title: gt`Voice settings`, image: "waveform" },
      ],
    },
  ]);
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
    }
  };
  return { menu, microphone: current, warm, select };
}
