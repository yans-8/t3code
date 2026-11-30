import type { ThreadTitleMark as Mark } from "@t3tools/shared/threadTitleIcon";
import { Text, View, type ColorValue } from "react-native";
import Svg, { Path } from "react-native-svg";

export const THREAD_TITLE_MARK_SIZE = 18;

export function ThreadTitleMark(props: { readonly mark: Mark; readonly color: ColorValue }) {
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
          stroke={props.color}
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
