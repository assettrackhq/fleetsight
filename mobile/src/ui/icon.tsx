// Every glyph in the app is an SF Symbol, so it matches the phone's weight, its optical size and
// whatever Apple changes about it next release. Nothing here is drawn by hand.
import { type SFSymbol, SymbolView, type SymbolWeight } from 'expo-symbols';
import { type StyleProp, View, type ViewStyle } from 'react-native';
import { FIXED, type Ink, inkColor, RADIUS, type Tone, toneColor, useTheme } from '@/theme';

export type { SFSymbol };

export interface IconProps {
  name: SFSymbol;
  size?: number;
  tone?: Ink;
  /** A colour the tone table has no name for: the ink of the button this sits inside. */
  colour?: string;
  weight?: SymbolWeight;
  label?: string;
  style?: StyleProp<ViewStyle>;
}

export function Icon({
  name,
  size = 17,
  tone,
  colour,
  weight = 'semibold',
  label,
  style,
}: IconProps) {
  const { c } = useTheme();
  const tint = colour ?? inkColor(c, tone);
  return (
    <SymbolView
      name={name}
      size={size}
      tintColor={tint}
      weight={weight}
      resizeMode="scaleAspectFit"
      accessible={Boolean(label)}
      accessibilityLabel={label}
      accessibilityElementsHidden={!label}
      importantForAccessibility={label ? 'yes' : 'no'}
      style={[{ width: size, height: size }, style]}
    />
  );
}

/**
 * The disclosure chevron, at the size and the tertiary grey UITableViewCell draws it: smaller and
 * lighter than the text it follows, because it is a hint and not a word.
 */
export function Chevron() {
  return <Icon name="chevron.right" size={13} tone="faint" weight="bold" />;
}

/**
 * The rounded square a settings row puts its symbol in. iOS fills it with the row's own colour and
 * sets the glyph in white, which is how a list of unlike rows still reads as one list.
 */
export const BADGE = 29;

export function Badge({ name, tone }: { name: SFSymbol; tone: Tone }) {
  const { c } = useTheme();
  return (
    <View
      style={{
        width: BADGE,
        height: BADGE,
        borderRadius: RADIUS.sm - 1,
        borderCurve: 'continuous',
        backgroundColor: toneColor(c, tone),
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Icon name={name} size={15} colour={FIXED.ink} weight="semibold" />
    </View>
  );
}
