import { useGT } from "gt-react-native";
import { Pressable, StyleSheet, View } from "react-native";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";
import { useResolveClassNames } from "uniwind";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { GlassSurface } from "../../components/ui/GlassSurface";
import * as Haptics from "../../lib/appHaptics";

export const ASK_T3_PILL_HEIGHT = 54;
const MIC_SIZE = 40;
/** How far above the pill the list starts fading out. */
const FADE_ABOVE = 56;

/**
 * The folded Duo's floating Ask T3 pill at the foot of the Threads list. The pill starts a new
 * thread; its mic starts one by voice. The list fades out under it instead of meeting a rule.
 */
export function AskT3Pill(props: {
  readonly left: number;
  readonly right: number;
  readonly bottom: number;
  readonly onNewThread: () => void;
  readonly onAskByVoice: () => void;
}) {
  const gt = useGT();
  // The gradient needs the list's color as a value: SVG stops take no class names.
  const screen = StyleSheet.flatten(useResolveClassNames("bg-screen"))?.backgroundColor;
  const fadeHeight = props.bottom + ASK_T3_PILL_HEIGHT + FADE_ABOVE;
  return (
    <>
      <View
        pointerEvents="none"
        className="absolute bottom-0 left-0 right-0"
        style={{ height: fadeHeight }}
      >
        <Svg width="100%" height="100%">
          <Defs>
            <LinearGradient id="ask-t3-fade" x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor={screen} stopOpacity={0} />
              <Stop offset="0.55" stopColor={screen} stopOpacity={1} />
              <Stop offset="1" stopColor={screen} stopOpacity={1} />
            </LinearGradient>
          </Defs>
          <Rect x="0" y="0" width="100%" height="100%" fill="url(#ask-t3-fade)" />
        </Svg>
      </View>
      <View
        pointerEvents="box-none"
        className="absolute"
        style={{ left: props.left, right: props.right, bottom: props.bottom }}
      >
        <GlassSurface
          tintColor={null}
          fallbackClassName="bg-card"
          style={{ borderRadius: ASK_T3_PILL_HEIGHT / 2 }}
        >
          <View
            className="flex-row items-center"
            style={{ height: ASK_T3_PILL_HEIGHT, paddingRight: 7, gap: 6 }}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Ask T3`}
              accessibilityHint={gt`Starts a new thread`}
              onPress={() => {
                void Haptics.selectionAsync();
                props.onNewThread();
              }}
              className="min-w-0 flex-1 flex-row items-center"
              style={({ pressed }) => ({
                height: ASK_T3_PILL_HEIGHT,
                paddingLeft: 18,
                gap: 10,
                opacity: pressed ? 0.7 : 1,
              })}
            >
              <SymbolView name="plus" size={18} tintColorClassName="accent-foreground-muted" />
              <Text className="flex-1 text-base text-foreground-tertiary" numberOfLines={1}>
                {gt({ context: "placeholder of the floating new-thread pill" })`Ask T3`}
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Ask T3 by voice`}
              accessibilityHint={gt`Starts a new thread with dictation`}
              hitSlop={6}
              onPress={() => {
                void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                props.onAskByVoice();
              }}
              className="items-center justify-center bg-foreground"
              style={({ pressed }) => ({
                width: MIC_SIZE,
                height: MIC_SIZE,
                borderRadius: MIC_SIZE / 2,
                opacity: pressed ? 0.75 : 1,
              })}
            >
              <SymbolView
                name="mic"
                size={18}
                tintColorClassName="accent-screen"
                weight="semibold"
              />
            </Pressable>
          </View>
        </GlassSurface>
      </View>
    </>
  );
}
