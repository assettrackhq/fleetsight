/** Where a window sits on the wall and how big it is, in pixels. */
export type Box = { x: number; y: number; w: number; h: number };

/** Windows snap to this, so two placed by hand line up. */
export const SNAP = 10;
export const snap = (v: number) => Math.round(v / SNAP) * SNAP;

/** One camera at 16:9 under the title bar; two side by side letterbox inside it. */
export const FIRST: Box = { x: 0, y: 0, w: 480, h: 300 };

/**
 * The next free spot for a new window: left to right across the wall, then a row down, so new
 * windows never land on each other.
 */
export function nextBox(taken: Box[], width: number): Box {
  const w = FIRST.w;
  const h = FIRST.h;
  const cols = Math.max(1, Math.floor((width + SNAP) / (w + SNAP)));
  for (let i = 0; ; i++) {
    const box = { x: (i % cols) * (w + SNAP), y: Math.floor(i / cols) * (h + SNAP), w, h };
    const clash = taken.some(
      (t) => box.x < t.x + t.w && t.x < box.x + box.w && box.y < t.y + t.h && t.y < box.y + box.h,
    );
    if (!clash) return box;
  }
}
