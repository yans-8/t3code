import { useGT } from "gt-react-native";

import { EmptyState } from "../../../components/ui/EmptyState";
import { ScreenScrollView } from "../../../components/ui/ScreenScrollView";
import { NativeStackScreenOptions } from "../../../native/StackHeader";

/** Placeholder for the Session tab; the session-mode build replaces this screen. */
export function SessionRouteScreen() {
  const gt = useGT();
  return (
    <>
      <NativeStackScreenOptions options={{ headerSearchBarOptions: undefined }} />
      <ScreenScrollView contentInsetAdjustmentBehavior="automatic">
        <EmptyState
          variant="plain"
          title={gt("Session", { $context: "navigation tab, session mode" })}
          detail={gt("Session mode arrives in a later build.")}
        />
      </ScreenScrollView>
    </>
  );
}
