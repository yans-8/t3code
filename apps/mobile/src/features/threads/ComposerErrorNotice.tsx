import { useGT } from "gt-react-native";
import { Pressable, View } from "react-native";
import { AppText } from "../../components/ui/AppText";
import { useComposerDraft } from "../../state/use-composer-drafts";
import { Notice } from "../../components/ui/Notice";

export function ComposerErrorNotice(props: {
  readonly message: string;
  readonly onDismiss: () => void;
  readonly draftKey?: string | null | undefined;
  readonly onReviewDraft?: (() => void) | undefined;
}) {
  const gt = useGT();
  const draft = useComposerDraft(props.draftKey ?? null);
  return (
    <View className="px-4 pb-3">
      <Notice
        message={props.message}
        icon="exclamationmark.circle"
        iconTone="danger"
        floating
        onDismiss={props.onDismiss}
        dismissLabel={gt("Dismiss error")}
      />
      {props.onReviewDraft && (draft.text.trim() || draft.attachments.length > 0) ? (
        <Pressable
          accessibilityRole="button"
          className="min-h-11 self-start justify-center px-2 active:opacity-70"
          onPress={props.onReviewDraft}
        >
          <AppText className="font-t3-medium text-primary">{gt("Review draft")}</AppText>
        </Pressable>
      ) : null}
    </View>
  );
}
