import { useGT } from "gt-react-native";
import { View } from "react-native";

import { EmptyState } from "../../components/ui/EmptyState";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { AppText as Text } from "../../components/ui/AppText";
import { NativeStackScreenOptions } from "../../native/StackHeader";
import { useWorkspaceTabs } from "../layout/workspace/WorkspaceTabsContext";
import { ThreadUndoNotice } from "../home/ThreadUndoNotice";
import { NeedsYouList } from "./NeedsYouList";
import { openNeedsYouEntry, useNeedsYouQueue } from "./needs-you-state";

/**
 * The phone's home tab: every thread waiting on the user, oldest first. Opening one starts Next,
 * so finishing it moves on to the next one.
 */
export function NeedsYouScreen() {
  const gt = useGT();
  const queue = useNeedsYouQueue();
  const bottomClearance = useWorkspaceTabs()?.bottomClearance ?? 0;
  return (
    <>
      <NativeStackScreenOptions options={{ headerSearchBarOptions: undefined }} />
      <ScreenScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{ paddingBottom: bottomClearance + 16 }}
      >
        {queue.length === 0 ? (
          <EmptyState
            variant="plain"
            title={gt("Nothing needs you")}
            detail={gt("Threads that wait on an approval, an answer or a restart show up here.")}
          />
        ) : (
          <>
            <View className="px-5 pb-1 pt-2">
              <Text className="text-xs text-foreground-muted">
                {gt(
                  "{count, plural, one {# thread waits on you} other {# threads wait on you}}, oldest first",
                  { count: queue.length },
                )}
              </Text>
            </View>
            <NeedsYouList queue={queue} onOpen={openNeedsYouEntry} />
          </>
        )}
      </ScreenScrollView>
      <ThreadUndoNotice visible />
    </>
  );
}
