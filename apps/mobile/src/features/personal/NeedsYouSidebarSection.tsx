import { useGT } from "gt-react-native";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { NeedsYouList } from "./NeedsYouList";
import { openNeedsYouEntry, useNeedsYouQueue, useOpenThreadKey } from "./needs-you-state";

/**
 * Needs you at the top of the iPad sidebar, as on the Mac: the same rows as the phone's home tab,
 * above the thread list. Hidden while nothing waits on the user.
 */
export function NeedsYouSidebarSection() {
  const gt = useGT();
  const queue = useNeedsYouQueue();
  const openKey = useOpenThreadKey();

  return (
    <View className={queue.length > 0 ? "pb-2" : undefined}>
      {queue.length > 0 ? (
        <View className="flex-row items-baseline gap-2 px-5 pb-1 pt-2">
          <Text className="font-t3-bold text-sm text-foreground">
            {gt("Needs you", { $context: "sidebar section of threads waiting on the user" })}
          </Text>
          <Text className="text-sm text-foreground-muted">{String(queue.length)}</Text>
        </View>
      ) : null}
      <NeedsYouList
        compact
        surface="drawer"
        queue={queue}
        selectedKey={openKey}
        onOpen={openNeedsYouEntry}
      />
      {queue.length > 0 ? <View className="mx-5 mt-1 h-px bg-border-subtle" /> : null}
    </View>
  );
}
