// The width text takes in the console's own font, measured on one offscreen canvas, so a label is
// cut or moved by what it is and not by a guess at an average character.

import { type TextSize, textSize } from '@/lib/type-scale';

let pen: CanvasRenderingContext2D | null = null;
let family = '';

export type Ink = { weight?: number; tabular?: boolean };

/**
 * `text` at the scale's `size` and `weight`, in pixels. `tabular` measures it as `tabular-nums` draws it: a canvas
 * cannot set font features, and tabular figures are each as wide as a zero.
 */
export function measure(text: string, size: TextSize, { weight = 400, tabular = false }: Ink = {}) {
  if (!pen) {
    pen = document.createElement('canvas').getContext('2d');
    family = getComputedStyle(document.body).fontFamily;
  }
  if (!pen) return 0;
  pen.font = `${weight} ${textSize(size)}px ${family}`;
  return Math.ceil(pen.measureText(tabular ? text.replace(/\d/g, '0') : text).width);
}
