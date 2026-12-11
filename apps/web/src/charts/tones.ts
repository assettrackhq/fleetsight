/**
 * The five validated series hues (theme.css), in the order the checker passed them; a sixth series
 * is not offered, it folds into a remainder. Both the report views and the sensor charts read this
 * one list, so a hue means the same thing on every screen.
 */
export const TONES = [
  'var(--chart-1)',
  'var(--chart-2)',
  'var(--chart-3)',
  'var(--chart-4)',
  'var(--chart-5)',
];

/**
 * A card's own hue for its single-series marks, read back as `var(--ink)`; set by the card's place
 * on the board, so neighbouring cards differ while a series inside a card keeps the TONES order.
 */
export const inkAt = (index: number) =>
  ({ '--ink': TONES[index % TONES.length] }) as Record<string, string>;
