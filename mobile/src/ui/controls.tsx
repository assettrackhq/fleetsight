// The things a finger lands on: a button, a field, and a strip of choices.
import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, type StyleProp, type ViewStyle } from 'react-native';
import { GUTTER, RADIUS, SPACE, TOUCH, tint, useTheme } from '@/theme';
import { Txt } from './base';
import { Icon, type SFSymbol } from './icon';

export interface ButtonProps {
  label: string;
  onPress: () => void;
  /**
   * `primary` is the filled accent button; `tinted` the accent at a twelfth under accent text;
   * `plain` and `danger` are words, which is what a bar button and a destructive choice are.
   */
  kind?: 'primary' | 'tinted' | 'plain' | 'danger';
  icon?: SFSymbol;
  busy?: boolean;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
}

export function Button({
  label,
  onPress,
  kind = 'primary',
  icon,
  busy,
  disabled,
  style,
}: ButtonProps) {
  const { c } = useTheme();
  const off = disabled || busy;
  const filled = kind === 'primary';
  const fill = filled ? c.accent : kind === 'tinted' ? tint(c.accent) : 'transparent';
  const ink = filled ? c.accentForeground : kind === 'danger' ? c.danger : c.accent;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      testID={label}
      accessibilityState={{ disabled: Boolean(off), busy: Boolean(busy) }}
      disabled={off}
      onPress={onPress}
      style={({ pressed }) => [
        {
          flexDirection: 'row',
          gap: SPACE.sm,
          backgroundColor: fill,
          borderRadius: RADIUS.md,
          borderCurve: 'continuous',
          minHeight: kind === 'plain' || kind === 'danger' ? TOUCH - 10 : TOUCH + 6,
          justifyContent: 'center',
          alignItems: 'center',
          paddingHorizontal: GUTTER,
          opacity: off ? 0.35 : pressed ? 0.6 : 1,
        },
        style,
      ]}
    >
      {busy ? (
        <ActivityIndicator color={ink} />
      ) : (
        <>
          {icon ? <Icon name={icon} size={16} colour={ink} /> : null}
          <Txt face="headline" style={{ color: ink }}>
            {label}
          </Txt>
        </>
      )}
    </Pressable>
  );
}

export function Tap({
  children,
  onPress,
  label,
  style,
  highlight,
}: {
  children: ReactNode;
  onPress: () => void;
  label?: string;
  style?: StyleProp<ViewStyle>;
  /** A row fills with the pressed colour; a word in a header fades. */
  highlight?: boolean;
}) {
  const { c } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      testID={label}
      onPress={onPress}
      hitSlop={SPACE.sm}
      style={({ pressed }) => [
        highlight
          ? { backgroundColor: pressed ? c.subtle : 'transparent' }
          : { opacity: pressed ? 0.4 : 1 },
        style,
      ]}
    >
      {children}
    </Pressable>
  );
}
