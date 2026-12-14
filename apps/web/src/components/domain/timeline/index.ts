// The unit's sensors around an event on one chart, on the same clock as the video: the play
// position runs through it, and a click on it moves the video. The window is zoomed and dragged on
// the chart itself, inside a wider stretch.

export { nearest } from '@/charts/svg';
export { lanesOf } from './lanes.js';
export { setPicked, toggled, usePicked } from './picks.js';
export * from './sensors.js';
export type { Mark, Picked, Span } from './shared.js';
export { MIN_WINDOW_MS, pickedCodec } from './shared.js';
