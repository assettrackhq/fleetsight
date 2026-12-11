// What a chart reads of the reader's look. The store is app/appearance.ts — this is the door the
// chart code uses, plus the one name Recharts needs that means nothing outside a chart.

import type { Curve } from '@fleetsight-core/contract';

export type { Curve, Palette } from '@fleetsight-core/contract';
export { useAppearance as useLook } from '@/app/appearance';

/// What Recharts calls the same three joins.
export const CURVE_TYPE: Record<Curve, 'linear' | 'monotone' | 'step'> = {
  smooth: 'monotone',
  straight: 'linear',
  step: 'step',
};
