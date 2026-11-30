import type { LinkPreviewEntry } from "@t3tools/client-runtime/personal/link-preview";
import type { PublicLinkCard } from "@t3tools/contracts";
import { Image } from "expo-image";
import { useGT } from "gt-react-native";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { cn } from "../../../lib/cn";
import { tryOpenWebLink } from "../../../lib/openExternalUrl";

export function LinkPreviewCard(props: {
  readonly entry: LinkPreviewEntry | PublicLinkCard;
  readonly onRemove?: () => void;
  readonly inCarousel?: boolean;
}) {
  const gt = useGT();
  const { entry } = props;
  const draft = "status" in entry ? entry : null;
  const draftPreview = draft?.status === "ready" ? draft.preview : null;
  const preview = "status" in entry ? draftPreview : entry;
  const site = preview?.siteName;
  const title =
    preview?.title ??
    (draft?.status === "loading" ? gt("Reading link…") : gt("No preview for this link"));
  const detail = preview
    ? draftPreview && draftPreview.source !== "web"
      ? [draftPreview.source, draftPreview.when, draftPreview.people.join(", ")]
          .filter(Boolean)
          .join(" · ")
      : preview.summary
    : draft?.status === "unavailable"
      ? (draft.reason ?? entry.url)
      : entry.url;
  return (
    <View
      className={cn(
        "flex-row items-center rounded-xl border border-border bg-card",
        props.inCarousel && "w-72",
      )}
    >
      <Pressable
        accessibilityRole="link"
        className="min-h-11 min-w-0 flex-1 flex-row items-center gap-2 px-3 py-2"
        onPress={() => void tryOpenWebLink(entry.url)}
      >
        <View className="min-w-0 flex-1 gap-0.5">
          {site && site !== title ? (
            <Text numberOfLines={1} className="text-xs text-foreground-muted">
              {site}
            </Text>
          ) : null}
          <Text numberOfLines={2} className="font-t3-medium text-sm text-foreground">
            {title}
          </Text>
          {detail ? (
            <Text numberOfLines={2} className="text-xs text-foreground-muted">
              {detail}
            </Text>
          ) : null}
        </View>
        {preview?.thumbnail ? (
          <Image
            accessible={false}
            source={preview.thumbnail}
            contentFit="cover"
            style={{ width: 48, height: 48, borderRadius: 8 }}
          />
        ) : null}
      </Pressable>
      {props.onRemove ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt("Remove link preview")}
          className="size-11 items-center justify-center self-start"
          onPress={props.onRemove}
        >
          <SymbolView name="xmark" size={12} tintColorClassName="accent-foreground-muted" />
        </Pressable>
      ) : null}
    </View>
  );
}
