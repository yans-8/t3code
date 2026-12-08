import { msg, T, useGT, useMessages, type Msg } from "gt-react-native";
import { useAtomValue } from "@effect/atom-react";
import { effectiveToolCallVisibility, type ToolCallVisibility } from "@t3tools/contracts/settings";
import { AsyncResult } from "effect/reactivity";
import { View } from "react-native";

import { AppText as Text } from "../../../../components/ui/AppText";
import { ListChoiceRow } from "../../../../components/ui/ListChoiceRow";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../../../state/preferences";
import { useAtomCommand } from "../../../../state/use-atom-command";
import { SettingsSection } from "../../components/SettingsSection";

const TOOL_CALL_VISIBILITY_OPTIONS: ReadonlyArray<{
  readonly value: ToolCallVisibility;
  readonly label: string | Msg;
}> = [
  { value: "focused", label: msg("Focused") },
  { value: "showAll", label: msg("Full activity") },
  { value: "hideAll", label: msg("Hide all") },
  { value: "zen", label: msg({ context: "tool call visibility: only final answers" })`Zen` },
];

export function ToolCallsAppearanceSection() {
  const gt = useGT();
  const m = useMessages();
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const preferences = useAtomValue(mobilePreferencesAtom);
  const selected = AsyncResult.isSuccess(preferences)
    ? effectiveToolCallVisibility(preferences.value.toolCallVisibility)
    : null;

  return (
    <View className="gap-3">
      <SettingsSection title={gt`Tool calls in chat`}>
        {TOOL_CALL_VISIBILITY_OPTIONS.map((option, index) => (
          <ListChoiceRow
            key={option.value}
            label={m(option.label)}
            selected={selected === option.value}
            separated={index > 0}
            disabled={selected === null}
            onPress={() => {
              void savePreferences({ toolCallVisibility: option.value });
            }}
          />
        ))}
      </SettingsSection>
      <Text className="px-2 text-sm text-foreground-muted">
        <T>
          Focused shows updates and groups routine work. Full activity shows more detail. Zen shows
          final answers only. Approvals, questions, and errors always show.
        </T>
      </Text>
    </View>
  );
}
