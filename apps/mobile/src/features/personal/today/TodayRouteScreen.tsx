import { useGT } from "gt-react-native";

import { EmptyState } from "../../../components/ui/EmptyState";
import { ScreenScrollView } from "../../../components/ui/ScreenScrollView";
import { NativeStackScreenOptions } from "../../../native/StackHeader";

/** Placeholder for the Today tab; the Today build replaces this screen. */
export function TodayRouteScreen() {
  const gt = useGT();
  return (
    <>
      <NativeStackScreenOptions options={{ headerSearchBarOptions: undefined }} />
      <ScreenScrollView contentInsetAdjustmentBehavior="automatic">
        <EmptyState
          variant="plain"
          title={gt("Today", { $context: "navigation tab, end-of-day summary and recordings" })}
          detail={gt("The end-of-day summary and recordings arrive in a later build.")}
        />
      </ScreenScrollView>
    </>
  );
}
