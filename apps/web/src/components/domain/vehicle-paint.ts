// The paints a unit may pick for its vehicle. The colours are the fixed `--paint-*` tokens of
// styles/theme.css, the same in both modes; a paint is a property of the vehicle, not of the theme.

import type { UnitColor } from '@/api';
import { tokenHex } from '@/styles/tokens';

const paint = (name: string) => tokenHex('light', `paint-${name}`);

/** The paints, as hex, for the model and the swatch alike. */
export const PAINT: Record<UnitColor, string> = {
  white: paint('white'),
  silver: paint('silver'),
  black: paint('black'),
  red: paint('red'),
  orange: paint('orange'),
  yellow: paint('yellow'),
  green: paint('green'),
  teal: paint('teal'),
  blue: paint('blue'),
  navy: paint('navy'),
  purple: paint('purple'),
  brown: paint('brown'),
};
