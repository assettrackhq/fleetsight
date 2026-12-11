// What one person's console looks like to them. The server keeps the row and never reads inside
// it: every value here means something to the console and nothing to an install, which is why this
// is not part of `/v1/settings`. It rides on `me` so a sign-in needs no second call.

import { z } from 'zod';
import {
  ACCENTS,
  BASES,
  CHART_STYLES,
  CURVES,
  DENSITIES,
  MOTIONS,
  PALETTES,
  RADII,
  SCALES,
  SHADOWS,
  THEMES,
  THOUSANDS,
} from './plain/appearance.js';
import { answer } from './primitives.js';

export const appearance = answer({
  theme: z.enum(THEMES),
  accent: z.enum(ACCENTS),
  density: z.enum(DENSITIES),
  scale: z.enum(SCALES),
  radius: z.enum(RADII),
  base: z.enum(BASES),
  shadow: z.enum(SHADOWS),
  motion: z.enum(MOTIONS),
  palette: z.enum(PALETTES),
  style: z.enum(CHART_STYLES),
  curve: z.enum(CURVES),
  grid: z.boolean().describe('The rules behind a chart.'),
  labels: z.boolean().describe('The figure written on each mark.'),
  area: z.boolean().describe('The fade under a line.'),
  markers: z.boolean().describe('A dot on every point of a line.'),
  thousands: z.enum(THOUSANDS),
}).meta({ id: 'Appearance' });
export type Appearance = z.infer<typeof appearance>;
