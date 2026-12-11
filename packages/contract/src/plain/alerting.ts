// What an event is called and how much it matters, and the words a letter about it is written from.
// The server writes the letters and the console previews them, so both fill the same templates here.
// No zod in here: the console reads the levels before it has parsed anything.
import type { Letters } from '../letters.js';
import { dress, type LetterBrand, type Written } from './letter-html.js';

/** The types the cameras this install speaks to send. Any other still lands, and is still listed. */
export const EVENT_TYPES = [
  'harsh_braking',
  'harsh_acceleration',
  'harsh_cornering',
  'speeding',
  'fatigue',
  'distraction',
  'phone_use',
  'no_seatbelt',
  'forward_collision',
  'lens_blocked',
] as const;

/// What a letter calls a type when the install named it nothing. The console shows its own
/// translations; a letter is written on the server, which does not know its reader's language.
const TYPE_NAMES: Record<string, string> = {
  harsh_braking: 'Harsh braking',
  harsh_acceleration: 'Harsh acceleration',
  harsh_cornering: 'Harsh cornering',
  speeding: 'Speeding',
  fatigue: 'Fatigue',
  distraction: 'Distraction',
  phone_use: 'Phone use',
  no_seatbelt: 'No seatbelt',
  forward_collision: 'Forward collision',
  lens_blocked: 'Lens blocked',
};

export function typeName(type: string, names: Record<string, string> = {}): string {
  const named = names[type]?.trim() || TYPE_NAMES[type];
  if (named) return named;
  const words = type.replace(/_/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * Four words for the camera's 0–10. A camera's number means what its maker decided, so an install
 * can pin a type to a level (`intake.levels`) and the card then carries that level's floor.
 */
export const LEVELS = ['low', 'medium', 'high', 'critical'] as const;
export type Level = (typeof LEVELS)[number];

export const LEVEL_FLOOR: Record<Level, number> = { low: 0, medium: 3, high: 5, critical: 7 };

export const levelOf = (severity: number): Level =>
  [...LEVELS].reverse().find((level) => severity >= LEVEL_FLOOR[level]) ?? 'low';

/**
 * What the install writes into its letters. `{name}` in a template is replaced by its value and an
 * unknown name is left as typed, so a typo shows in the preview instead of vanishing. `names`
 * renames a type in letters only. Plain text throughout: the letter's markup is the contract's, and
 * an owner chooses words, not tags.
 */
export const TEMPLATE_KEYS = [
  'singleSubject',
  'singleHeading',
  'singleBody',
  'singleButton',
  'digestSubject',
  'digestHeading',
  'digestBody',
  'line',
  'more',
  'digestButton',
] as const;
export type Template = (typeof TEMPLATE_KEYS)[number];

export type LetterKind = Letters['single'];
export type LetterSender = Letters['sender'];

const ALERT_FIELDS = ['fleet', 'time', 'unit', 'type', 'level'] as const;

/// The values each template is given. `{events}` is the digest's lines, each written from `line`.
export const LETTER_FIELDS: Record<Template, readonly string[]> = {
  singleSubject: ALERT_FIELDS,
  singleHeading: ALERT_FIELDS,
  singleBody: [...ALERT_FIELDS, 'speed', 'link'],
  singleButton: [],
  digestSubject: ['fleet', 'count'],
  digestHeading: ['fleet', 'count'],
  digestBody: ['fleet', 'count', 'events'],
  line: ['time', 'unit', 'type', 'level', 'speed', 'link'],
  more: ['count'],
  digestButton: ['count'],
};

export const DEFAULT_LETTERS: Letters = {
  singleSubject: '{fleet}: {type} on {unit}',
  singleHeading: '{type} on {unit}',
  singleBody: 'Level: {level}.\nAt {time}, speed {speed}.',
  singleButton: 'Open the event',
  digestSubject: '{fleet}: {count} events need looking at',
  digestHeading: '{count} events need looking at',
  digestBody: 'These came in on {fleet}:\n\n{events}',
  line: '{time}  {unit}  {type}, {level}',
  more: '…and {count} more on the board.',
  digestButton: 'Open Events',
  single: { enabled: true, button: true },
  digest: { enabled: true, button: true },
  sender: { name: '', replyTo: '', signature: '' },
  names: {},
};

export const fillLetter = (template: string, values: Record<string, string>): string =>
  template.replace(/\{(\w+)\}/g, (whole, key: string) => values[key] ?? whole);

/** One event as a letter shows it, already formatted in the install's zone and units. */
export interface LetterEvent {
  unit: string;
  type: string;
  severity: number;
  time: string;
  speed: string;
  link: string;
}

const tidy = (text: string): string =>
  text
    .split('\n')
    .map((row) => row.trimEnd())
    .join('\n')
    .trim();

export interface WriteOptions {
  /** Which colours the markup is drawn in; unset leaves the choice to the reader's mail client. */
  scheme?: 'light' | 'dark';
  /** Marks each part of the markup, for a preview that shows which one just changed. */
  parts?: boolean;
}

/**
 * One letter to one person. A single event is written from the `single*` templates and several from
 * the digest; past `most` lines the rest are counted in `more` rather than listed. `board` is where
 * the digest's button goes. `enabled` is the install's say on whether this kind goes out at all.
 */
export function writeLetter(
  set: Letters,
  fleet: string,
  events: LetterEvent[],
  most: number,
  brand: LetterBrand,
  board: string,
  options: WriteOptions = {},
): Written & { enabled: boolean } {
  const valuesOf = (one: LetterEvent) => ({
    fleet,
    time: one.time,
    unit: one.unit,
    type: typeName(one.type, set.names),
    level: levelOf(one.severity),
    speed: one.speed,
    link: one.link,
  });
  const button = (label: string, url: string, shown: boolean) =>
    shown && url && label.trim() ? { label, url } : null;
  const [first] = events;
  if (events.length === 1 && first) {
    const values = valuesOf(first);
    const subject = tidy(fillLetter(set.singleSubject, values));
    const written = dress(
      {
        subject,
        heading: tidy(fillLetter(set.singleHeading, values)),
        blocks: [{ text: tidy(fillLetter(set.singleBody, values)) }],
        button: button(tidy(fillLetter(set.singleButton, values)), first.link, set.single.button),
      },
      set.sender,
      brand,
      options,
    );
    return { ...written, enabled: set.single.enabled };
  }
  const shown = events.slice(0, most).map((one) => tidy(fillLetter(set.line, valuesOf(one))));
  const rest = events.length - shown.length;
  if (rest > 0) shown.push(fillLetter(set.more, { count: String(rest) }));
  const values = { fleet, count: String(events.length) };
  const [before = '', after = ''] = set.digestBody.split('{events}');
  const blocks = [
    { text: tidy(fillLetter(before, values)) },
    ...(set.digestBody.includes('{events}') ? [{ rows: shown }] : []),
    { text: tidy(fillLetter(after, values)) },
  ].filter((block) => 'rows' in block || block.text);
  const written = dress(
    {
      subject: tidy(fillLetter(set.digestSubject, values)),
      heading: tidy(fillLetter(set.digestHeading, values)),
      blocks,
      button: button(tidy(fillLetter(set.digestButton, values)), board, set.digest.button),
    },
    set.sender,
    brand,
    options,
  );
  return { ...written, enabled: set.digest.enabled };
}
