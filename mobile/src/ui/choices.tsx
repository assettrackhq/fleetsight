// Picking one of a set: segments when the set is short and fixed, capsules when it is neither.
import { useRef } from 'react';
import {
  Pressable,
  ScrollView,
  type ScrollViewInstance,
  type StyleProp,
  useWindowDimensions,
  View,
  type ViewStyle,
} from 'react-native';
import { feel } from '@/lib/feel';
import { ACCESSIBLE_SCALE, GUTTER, LIFT, RADIUS, SPACE, TOUCH, useTheme } from '@/theme';
import { Txt } from './base';

export interface Choice<T extends string> {
  value: T;
  label: string;
}

/**
 * UISegmentedControl: one choice always stands, and the chosen one is a raised card on a filled
 * track. This is the shape for a short fixed set — a filter with four states, a unit's tabs. At
 * accessibility text sizes a row of four cannot hold its words, so the segments stack instead.
 */
export function Segments<T extends string>({
  choices,
  chosen,
  onChoose,
  label,
  style,
}: {
  choices: Choice<T>[];
  chosen: T;
  onChoose: (value: T) => void;
  label?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const { c } = useTheme();
  const stacked = useWindowDimensions().fontScale >= ACCESSIBLE_SCALE;
  return (
    <View
      accessibilityLabel={label}
      style={[
        {
          flexDirection: stacked ? 'column' : 'row',
          backgroundColor: c.subtle,
          borderRadius: RADIUS.sm + 1,
          borderCurve: 'continuous',
          padding: 2,
        },
        style,
      ]}
    >
      {choices.map((choice) => {
        const on = choice.value === chosen;
        return (
          <Pressable
            key={choice.value}
            accessibilityRole="button"
            accessibilityState={{ selected: on }}
            onPress={() => {
              if (!on) feel.select();
              onChoose(choice.value);
            }}
            style={({ pressed }) => [
              {
                flex: stacked ? undefined : 1,
                ...(stacked ? { minHeight: TOUCH, paddingVertical: SPACE.xs } : { height: 30 }),
                alignItems: 'center',
                justifyContent: 'center',
                borderRadius: RADIUS.sm - 1,
                borderCurve: 'continuous',
                backgroundColor: on ? c.thumb : 'transparent',
                opacity: pressed ? 0.6 : 1,
              },
              on ? { ...LIFT, shadowOpacity: 0.12, shadowRadius: 3 } : null,
            ]}
          >
            <Txt face="footnote" weight={on ? '600' : '500'} numberOfLines={stacked ? 0 : 1}>
              {choice.label}
            </Txt>
          </Pressable>
        );
      })}
    </View>
  );
}

/**
 * One scrolling row of capsules, where a second tap on the chosen one clears it. For a set too
 * long or too open-ended to be segments — a fortnight of days, a list of groups. A capsule is 32
 * tall because a row of 44-tall ones reads as a row of buttons; the target is grown back to 44
 * with hitSlop, which is what the guidelines ask for — the target, not the paint.
 */
export function Chips<T extends string>({
  choices,
  chosen,
  onChoose,
  label,
}: {
  choices: Choice<T>[];
  chosen: T | null;
  onChoose: (value: T | null) => void;
  label?: string;
}) {
  const { c } = useTheme();
  const row = useRef<ScrollViewInstance>(null);
  const shown = useRef(false);
  return (
    <ScrollView
      ref={row}
      horizontal
      showsHorizontalScrollIndicator={false}
      accessibilityLabel={label}
      contentContainerStyle={{ gap: SPACE.sm, paddingHorizontal: GUTTER }}
    >
      {choices.map((choice) => {
        const on = choice.value === chosen;
        return (
          <Pressable
            key={choice.value}
            accessibilityRole="button"
            accessibilityState={{ selected: on }}
            hitSlop={{ top: SPACE.sm, bottom: SPACE.sm }}
            onLayout={(event) => {
              // A preset choice far along the row starts on screen, once; later taps leave it be.
              if (!on || shown.current) return;
              shown.current = true;
              const x = Math.max(0, event.nativeEvent.layout.x - GUTTER);
              row.current?.scrollTo({ x, animated: false });
            }}
            onPress={() => {
              feel.select();
              onChoose(on ? null : choice.value);
            }}
            style={({ pressed }) => ({
              backgroundColor: on ? c.accent : c.subtle,
              borderRadius: RADIUS.pill,
              height: 32,
              justifyContent: 'center',
              paddingHorizontal: SPACE.md + 2,
              opacity: pressed ? 0.6 : 1,
            })}
          >
            <Txt
              face="footnote"
              weight="600"
              style={{ color: on ? c.accentForeground : c.foreground }}
            >
              {choice.label}
            </Txt>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}
