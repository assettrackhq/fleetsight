// A unit's marker on the fleet map: its van, and the tag with its name.

import { cn } from '@/lib/cn';

/** A unit on the map: its van, and its name under it. */
export function unitMarker(canvas: HTMLCanvasElement) {
  const el = document.createElement('div');
  el.style.cursor = 'pointer';
  const name = document.createElement('span');
  el.append(canvas, name);
  return el;
}

const TAG =
  'pointer-events-none absolute left-1/2 flex -translate-x-1/2 items-center gap-1 whitespace-nowrap rounded px-1 text-caption leading-4 font-medium shadow-pop';

/**
 * The name sits just under the van as drawn, after the dot the units list shows for its line,
 * green or grey; what the van is doing is the road and the sign beside it. The chosen unit's name
 * is the one set dark.
 */
export function nameTag(el: HTMLElement, name: string, line: string, chosen: boolean, top: number) {
  const tag = el.querySelector('span');
  if (!tag) return;
  const dot = document.createElement('i');
  dot.className = 'size-1.5 shrink-0 rounded-full';
  dot.style.background = line;
  tag.replaceChildren(dot, name);
  tag.style.top = `${top + 2}px`;
  tag.className = cn(TAG, chosen ? 'bg-foreground text-background' : 'bg-card text-foreground');
}
