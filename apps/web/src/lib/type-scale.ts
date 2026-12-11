// The type scale's sizes in pixels, read from the theme for text drawn outside a class: SVG labels
// and the widths charts measure on a canvas.

export type TextSize =
  | 'micro'
  | 'tick'
  | 'caption'
  | 'label'
  | 'body'
  | 'field'
  | 'title'
  | 'heading'
  | 'figure'
  | 'figure-lg'
  | 'stat'
  | 'hero';

export const TEXT_SIZES: TextSize[] = [
  'micro',
  'tick',
  'caption',
  'label',
  'body',
  'field',
  'title',
  'heading',
  'figure',
  'figure-lg',
  'stat',
  'hero',
];

const read = new Map<TextSize, number>();

/** `--text-<size>` in pixels; 0 where no stylesheet is loaded, as in tests. */
export function textSize(size: TextSize): number {
  const known = read.get(size);
  if (known !== undefined) return known;
  const px = Number.parseFloat(
    getComputedStyle(document.documentElement).getPropertyValue(`--text-${size}`),
  );
  if (Number.isNaN(px)) return 0;
  read.set(size, px);
  return px;
}
