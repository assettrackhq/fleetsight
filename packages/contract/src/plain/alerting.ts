// How much an event matters, and what every letter about one shares until an owner changes it.
// No zod in here: the console reads the levels before it has parsed anything.
import type { Letters } from '../letters.js';

/**
 * Four words for the 0–10 a card carries. An alert names a level, and the card it makes carries
 * that level's floor, whatever the camera's maker meant by its own number.
 */
export const LEVELS = ['low', 'medium', 'high', 'critical'] as const;
export type Level = (typeof LEVELS)[number];

export const LEVEL_FLOOR: Record<Level, number> = { low: 0, medium: 3, high: 5, critical: 7 };

export const levelOf = (severity: number): Level =>
  [...LEVELS].reverse().find((level) => severity >= LEVEL_FLOOR[level]) ?? 'low';

export const DEFAULT_LETTERS: Letters = {
  singleButton: 'Open the event',
  sender: { name: '', replyTo: '', signature: '' },
  names: {},
};

/// Fills an alert's template. A field the firing lacks is left empty, because the same template
/// serves a start, which has no duration, and an end.
export const fillAlert = (template: string, values: Partial<Record<string, string>>): string =>
  template.replace(/\{(\w+)\}/g, (_, key: string) => values[key] ?? '');
