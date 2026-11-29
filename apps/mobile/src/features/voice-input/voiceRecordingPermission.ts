import { requestRecordingPermissionsAsync } from "expo-audio";
import { AppState, Platform } from "react-native";

export function createVoiceRecordingPermission(onBackground: () => void) {
  let requesting = false;
  let disposed = false;
  let resume: (() => void) | null = null;
  let cachedGranted: Awaited<ReturnType<typeof requestRecordingPermissionsAsync>> | null = null;
  const subscription = AppState.addEventListener("change", (state) => {
    if (state === "active") {
      cachedGranted = null;
      resume?.();
    }
    if (state === "background" && !requesting) onBackground();
  });
  return {
    requestPermission: async () => {
      if (cachedGranted) return cachedGranted;
      if (Platform.OS !== "android") {
        const permission = await requestRecordingPermissionsAsync();
        if (!disposed && permission.granted) cachedGranted = permission;
        return permission;
      }
      // Android's permission activity backgrounds the app; resume before preparing Google's model.
      requesting = true;
      try {
        const permission = await requestRecordingPermissionsAsync();
        if (!disposed && AppState.currentState !== "active") {
          await new Promise<void>((resolve) => {
            resume = resolve;
          });
        }
        if (!disposed && permission.granted) cachedGranted = permission;
        return permission;
      } finally {
        requesting = false;
        resume = null;
      }
    },
    dispose: () => {
      disposed = true;
      cachedGranted = null;
      subscription.remove();
      resume?.();
    },
  };
}
