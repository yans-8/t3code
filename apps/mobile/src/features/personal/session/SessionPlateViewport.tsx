import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";

const styles = StyleSheet.create({
  viewport: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, overflow: "hidden" },
});

/** Keep the sliding plate inside the phone session, below the status bar. */
export function SessionPlateViewport({ children }: { readonly children: ReactNode }) {
  return (
    <View pointerEvents="box-none" style={styles.viewport}>
      {children}
    </View>
  );
}
