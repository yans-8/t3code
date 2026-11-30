import type { ThreadTitleMark as Mark } from "@t3tools/shared/threadTitleIcon";
import { Text, View } from "react-native";
import Svg, { Path } from "react-native-svg";

import { useAppearancePreferences } from "../features/settings/appearance/AppearancePreferencesProvider";
import { threadTitleMarkColor } from "../lib/threadTitleMarkColor";

export const THREAD_TITLE_MARK_SIZE = 18;

export function ThreadTitleMark(props: { readonly mark: Mark; readonly surfaceColor: string }) {
  const { themeAppearance } = useAppearancePreferences();
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      pointerEvents="none"
      className="shrink-0 items-center justify-center"
      style={{ width: THREAD_TITLE_MARK_SIZE, height: THREAD_TITLE_MARK_SIZE }}
    >
      {props.mark.kind === "emoji" ? (
        <Text allowFontScaling={false} style={{ fontSize: 14 }}>
          {props.mark.emoji}
        </Text>
      ) : (
        <Svg
          width={THREAD_TITLE_MARK_SIZE}
          height={THREAD_TITLE_MARK_SIZE}
          viewBox="0 0 24 24"
          fill="none"
          stroke={threadTitleMarkColor(props.mark.subject, themeAppearance, props.surfaceColor)}
          strokeWidth={1.7}
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <Path
            d={props.mark.path}
            transform={props.mark.detailPath ? "translate(1 1) scale(.76)" : undefined}
          />
          {props.mark.detailPath ? <Path d={props.mark.detailPath} /> : null}
        </Svg>
      )}
    </View>
  );
}
