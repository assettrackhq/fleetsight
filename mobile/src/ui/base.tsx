// The pieces every screen is built from. None of them knows what a unit or an event is.
import type { ReactNode } from 'react';
import {
  ActivityIndicator,
  type StyleProp,
  Text,
  type TextStyle,
  View,
  type ViewStyle,
} from 'react-native';
import {
  type Face,
  GUTTER,
  HAIRLINE,
  type Ink,
  inkColor,
  RADIUS,
  type Role,
  SPACE,
  type Tone,
  TYPE,
  tint,
  toneColor,
  useTheme,
} from '@/theme';
import { Icon, type SFSymbol } from './icon';

export interface TxtProps {
  children: ReactNode;
  /** The part this line plays on the screen; the size follows from it. */
  face?: Role;
  tone?: Ink;
  /** Heavier than the role asks for, where one line of a pair must lead. */
  weight?: TextStyle['fontWeight'];
  numberOfLines?: number;
  /** Times and distances line up in a column only if their digits are the same width. */
  tabular?: boolean;
  /** VoiceOver reads a heading as one, and lets a reader jump between them. */
  heading?: boolean;
  align?: TextStyle['textAlign'];
  /** Makes the text a link; the caller says where it leads. */
  onPress?: () => void;
  style?: StyleProp<TextStyle>;
}

export function Txt({
  children,
  face = 'body',
  tone,
  weight,
  numberOfLines,
  tabular,
  heading,
  align,
  onPress,
  style,
}: TxtProps) {
  const { c } = useTheme();
  const cut: Face = TYPE[face];
  const colour = inkColor(c, tone);
  return (
    <Text
      numberOfLines={numberOfLines}
      onPress={onPress}
      accessibilityRole={heading ? 'header' : onPress ? 'link' : undefined}
      // Dynamic Type is honoured up to the step where this role would break the layout it is in.
      maxFontSizeMultiplier={cut.maxScale}
      style={[
        {
          color: colour,
          fontSize: cut.fontSize,
          lineHeight: cut.lineHeight,
          fontWeight: weight ?? cut.fontWeight,
          letterSpacing: cut.letterSpacing,
          textAlign: align,
        },
        tabular ? { fontVariant: ['tabular-nums'] } : null,
        style,
      ]}
    >
      {children}
    </Text>
  );
}

/**
 * A grouped-list surface: a card the width of the content inset, standing on the page colour.
 * iOS gives it no border — the two surfaces are the edge — and a continuous corner, which is the
 * squircle every system surface is cut with and the first thing that is wrong when one is not.
 */
export function Card({
  children,
  style,
  padded = true,
}: {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  /** Off for a card whose rows pad themselves, so a separator can run the full width. */
  padded?: boolean;
}) {
  const { c } = useTheme();
  return (
    <View
      style={[
        {
          backgroundColor: c.card,
          borderRadius: RADIUS.md,
          borderCurve: 'continuous',
          overflow: 'hidden',
          padding: padded ? GUTTER : 0,
          gap: padded ? SPACE.sm : 0,
        },
        style,
      ]}
    >
      {children}
    </View>
  );
}

export function Row({
  children,
  gap = SPACE.sm,
  between,
  top,
  style,
}: {
  children: ReactNode;
  gap?: number;
  between?: boolean;
  /** Rows of two lines against a pill align at the top, not the middle. */
  top?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <View
      style={[
        {
          flexDirection: 'row',
          alignItems: top ? 'flex-start' : 'center',
          gap,
          justifyContent: between ? 'space-between' : 'flex-start',
        },
        style,
      ]}
    >
      {children}
    </View>
  );
}

/**
 * A status as a word in its own tone, on the tint iOS fills a quiet control with. A symbol in
 * front of it says the same thing again in shape, for a reader who cannot sort the colours.
 */
export function Pill({ label, tone, icon }: { label: string; tone: Tone; icon?: SFSymbol }) {
  const { c } = useTheme();
  const colour = toneColor(c, tone);
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: SPACE.xs,
        backgroundColor: tint(colour),
        borderRadius: RADIUS.sm,
        borderCurve: 'continuous',
        paddingHorizontal: SPACE.sm - 1,
        paddingVertical: 3,
      }}
    >
      {icon ? <Icon name={icon} size={11} colour={colour} weight="bold" /> : null}
      <Txt face="caption" weight="600" style={{ color: colour }}>
        {label}
      </Txt>
    </View>
  );
}

/**
 * The line between two rows: one pixel, and inset to where the text starts. A separator that runs
 * under the leading edge reads as a rule across the card; one that starts at the text reads as the
 * gap between two rows, which is what it is.
 */
export function Divider({ inset = 0 }: { inset?: number }) {
  const { c } = useTheme();
  return <View style={{ height: HAIRLINE, backgroundColor: c.border, marginLeft: inset }} />;
}

/**
 * Nothing to show, said the way iOS says it since 17: a large faint symbol, a line in the body
 * weight and a sentence under it. An empty screen with only grey prose on it reads as a broken one.
 */
export function Empty({ children, icon }: { children: ReactNode; icon?: SFSymbol }) {
  return (
    <View style={{ padding: SPACE.xxl, alignItems: 'center', gap: SPACE.md }}>
      {icon ? <Icon name={icon} size={44} tone="faint" weight="regular" /> : null}
      <Txt face="callout" tone="muted" align="center">
        {children}
      </Txt>
    </View>
  );
}

export function Busy({ label }: { label?: string }) {
  return (
    <View style={{ padding: SPACE.xl, alignItems: 'center', gap: SPACE.md }}>
      <ActivityIndicator />
      {label ? (
        <Txt face="subhead" tone="muted" align="center">
          {label}
        </Txt>
      ) : null}
    </View>
  );
}

/**
 * What the install refused, in the tone of a refusal and never as a crash, and nothing while
 * nothing was. `inset` keeps it at the screen margin, among a page's sections rather than in one.
 */
export function Refusal({ children, inset }: { children: ReactNode; inset?: boolean }) {
  const { c } = useTheme();
  if (children === null || children === undefined || children === '') return null;
  return (
    <Row
      top
      gap={SPACE.sm}
      style={{
        backgroundColor: tint(c.danger),
        marginHorizontal: inset ? GUTTER : 0,
        borderRadius: RADIUS.md,
        borderCurve: 'continuous',
        padding: SPACE.md,
      }}
    >
      <Icon name="exclamationmark.triangle.fill" size={15} tone="danger" />
      <Txt face="subhead" tone="danger" style={{ flex: 1 }}>
        {children}
      </Txt>
    </Row>
  );
}
