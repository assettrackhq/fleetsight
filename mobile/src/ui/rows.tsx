// A grouped list, the shape iOS puts almost everything in: a quiet heading, a card of rows, and
// one line between rows that starts where the text does. The card is inset from the screen edge
// and its heading and note are inset again, so they line up with the text in the rows.
import { Children, type ReactNode } from 'react';
import { Pressable, type StyleProp, View, type ViewStyle } from 'react-native';
import { GUTTER, SPACE, TOUCH, type Tone, useTheme } from '@/theme';
import { Card, Divider, Row, Txt } from './base';
import { BADGE, Badge, Chevron, type SFSymbol } from './icon';

export function Group({
  title,
  note,
  children,
  style,
}: {
  title?: string;
  /** The sentence under a group, where iOS explains what the rows above it do. */
  note?: string;
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  const rows = Children.toArray(children).filter(Boolean);
  return (
    <View style={[{ gap: SPACE.sm, marginHorizontal: GUTTER }, style]}>
      {title ? (
        <Txt face="section" tone="muted" heading style={{ paddingHorizontal: GUTTER }}>
          {title}
        </Txt>
      ) : null}
      <Card padded={false}>
        {rows.map((row, at) => (
          // The array is the group's own children in their written order: nothing reorders or
          // keys them but this map, so the index is the identity.
          // biome-ignore lint/suspicious/noArrayIndexKey: the order is the list
          <View key={at}>
            {at > 0 ? <Divider inset={GUTTER} /> : null}
            {row}
          </View>
        ))}
      </Card>
      {note ? (
        <Txt face="footnote" tone="muted" style={{ paddingHorizontal: GUTTER }}>
          {note}
        </Txt>
      ) : null}
    </View>
  );
}

export interface ListRowProps {
  title: string;
  subtitle?: string;
  /** A subtitle that is a warning rather than a description. */
  subtitleTone?: Tone;
  /** The answer on the trailing edge: a figure, a state, the choice a sheet would change. */
  value?: string;
  /** Anything the trailing edge needs that is not a word: a pill, a dot, a spinner. */
  trailing?: ReactNode;
  leading?: ReactNode;
  /** The symbol on its tinted square that a Settings row leads with. */
  icon?: SFSymbol;
  /** What the icon's square is filled with, and the colour of the title when one is given. */
  iconTone?: Tone;
  tone?: Tone;
  onPress?: () => void;
  /** A row that opens something shows the chevron; one that only reports does not. */
  chevron?: boolean;
  /** The row the rest of the screen is currently about, which iOS leaves filled. */
  selected?: boolean;
  lines?: number;
  /** Saved prose is present in full, not a summary cut off by the row. */
  untruncated?: boolean;
  /** Work under way, 0 to 1: a thin bar under the subtitle, as Files shows a download. */
  progress?: number;
}

/**
 * One row of a group. Tall enough for a finger whatever it holds, and when it can be tapped it
 * fills with the pressed colour rather than fading: iOS highlights the whole row, and a fade
 * reads as the row going away.
 */
export function ListRow({
  title,
  subtitle,
  subtitleTone,
  value,
  trailing,
  leading,
  icon,
  iconTone = 'accent',
  tone,
  onPress,
  chevron,
  selected,
  lines = 1,
  untruncated = false,
  progress,
}: ListRowProps) {
  const { c } = useTheme();
  const shows = chevron ?? Boolean(onPress);
  const body = (pressed: boolean) => (
    <Row
      between
      gap={SPACE.md}
      style={{
        minHeight: TOUCH,
        paddingHorizontal: GUTTER,
        paddingVertical: SPACE.sm,
        backgroundColor: pressed || selected ? c.subtle : 'transparent',
      }}
    >
      {icon ? <Badge name={icon} tone={iconTone} /> : leading}
      <View style={{ flex: 1, gap: 1 }}>
        <Txt
          face="body"
          tone={tone}
          weight={selected ? '600' : undefined}
          numberOfLines={untruncated ? undefined : lines}
        >
          {title}
        </Txt>
        {subtitle ? (
          <Txt face="footnote" tone={subtitleTone ?? 'muted'} numberOfLines={2}>
            {subtitle}
          </Txt>
        ) : null}
        {progress === undefined ? null : (
          <View
            accessibilityRole="progressbar"
            accessibilityValue={{ min: 0, max: 100, now: Math.round(progress * 100) }}
            style={{ height: 4, borderRadius: 2, backgroundColor: c.subtle, marginTop: SPACE.xs }}
          >
            <View
              style={{
                width: `${Math.min(1, Math.max(0, progress)) * 100}%`,
                height: 4,
                borderRadius: 2,
                backgroundColor: c.accent,
              }}
            />
          </View>
        )}
      </View>
      {value ? (
        <Txt face="subhead" tone="muted" tabular numberOfLines={1}>
          {value}
        </Txt>
      ) : null}
      {trailing}
      {shows ? <Chevron /> : null}
    </Row>
  );

  if (!onPress) return body(false);
  return (
    <Pressable accessibilityRole="button" onPress={onPress}>
      {({ pressed }) => body(pressed)}
    </Pressable>
  );
}

/**
 * The line between two rows of a list whose rows carry a badge: iOS starts it where the text starts,
 * and the inset beside it is the row's colour, not the page's.
 */
export function RowDivider() {
  const { c } = useTheme();
  return (
    <View style={{ backgroundColor: c.card }}>
      <Divider inset={GUTTER + BADGE + SPACE.md} />
    </View>
  );
}
