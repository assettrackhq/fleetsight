// Moments and calendar days in the reader's IANA zone. A missing zone means the phone's own.

const DAY_MS = 86_400_000;

type Pattern = 'time' | 'timeSeconds' | 'dateTime' | 'day' | 'parts';
const OPTIONS: Record<Pattern, Intl.DateTimeFormatOptions> = {
  time: { hour: '2-digit', minute: '2-digit' },
  timeSeconds: { hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' },
  dateTime: { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' },
  day: { weekday: 'short', day: 'numeric', month: 'short' },
  parts: {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  },
};

// Formatting every list row costs much less than constructing its formatter. The zone is part of the
// key: a personal zone changed in the console must not inherit the phone's formatter on the reload.
const formats = new Map<string, Intl.DateTimeFormat | null>();
const formatIn = (pattern: Pattern, zone?: string): Intl.DateTimeFormat | null => {
  const key = `${pattern}:${zone ?? ''}`;
  if (formats.has(key)) return formats.get(key) ?? null;
  try {
    const made = new Intl.DateTimeFormat(
      pattern === 'parts' ? 'en-US-u-ca-gregory-nu-latn' : undefined,
      { ...OPTIONS[pattern], timeZone: zone },
    );
    formats.set(key, made);
    return made;
  } catch {
    // A phone can have older tzdata than its install. Follow the phone rather than taking down the
    // view; when even its default zone cannot be read, the helpers below use UTC.
    const fallback = zone === undefined ? null : formatIn(pattern);
    formats.set(key, fallback);
    return fallback;
  }
};

const utcParts = (when: Date) => ({
  year: `${when.getUTCFullYear()}`,
  month: `${when.getUTCMonth() + 1}`.padStart(2, '0'),
  day: `${when.getUTCDate()}`.padStart(2, '0'),
  hour: `${when.getUTCHours()}`.padStart(2, '0'),
  minute: `${when.getUTCMinutes()}`.padStart(2, '0'),
  second: `${when.getUTCSeconds()}`.padStart(2, '0'),
});

const partsOf = (when: Date, zone?: string) => {
  if (Number.isNaN(when.getTime())) return null;
  const made = formatIn('parts', zone);
  if (!made) return utcParts(when);
  try {
    const parts: Record<string, string> = {};
    for (const part of made.formatToParts(when)) parts[part.type] = part.value;
    return parts;
  } catch {
    // Constructed formatters are not guaranteed to have a working parts reader.
    return utcParts(when);
  }
};

const dateText = (pattern: Exclude<Pattern, 'parts'>, iso: string, zone?: string): string => {
  const when = new Date(iso);
  if (Number.isNaN(when.getTime())) return 'Invalid Date';
  const made = formatIn(pattern, zone);
  if (made) return made.format(when);
  // No usable Intl is unusual, but a viewer must still be able to read an instant. UTC is the
  // server's own last-resort zone for a runtime that cannot format any zone.
  const parts = utcParts(when);
  return pattern === 'time'
    ? `${parts.hour}:${parts.minute}`
    : pattern === 'timeSeconds'
      ? `${parts.hour}:${parts.minute}:${parts.second}`
      : pattern === 'dateTime'
        ? `${parts.day} ${parts.month} ${parts.year}, ${parts.hour}:${parts.minute}`
        : `${parts.year}-${parts.month}-${parts.day}`;
};

export const time = (iso: string, zone?: string): string => dateText('time', iso, zone);
export const timeSeconds = (iso: string, zone?: string): string =>
  dateText('timeSeconds', iso, zone);
export const dateTime = (iso: string, zone?: string): string => dateText('dateTime', iso, zone);

/** `YYYY-MM-DD` as the reader's calendar names the instant. */
export const dayOf = (when: Date, zone?: string): string => {
  const parts = partsOf(when, zone);
  if (!parts) return 'Invalid Date';
  return `${parts.year}-${parts.month}-${parts.day}`;
};

const shift = (day: string, days: number): string =>
  new Date(Date.parse(`${day}T00:00:00.000Z`) + days * DAY_MS).toISOString().slice(0, 10);

/** Calendar subtraction on day stamps, not on the day's 23-, 24- or 25-hour span. */
export const dayStamp = (back: number, zone?: string): string =>
  shift(dayOf(new Date(), zone), -back);

export const dayLabel = (day: string, zone?: string, today = dayStamp(0, zone)): string => {
  if (day === today) return 'Today';
  if (day === dayStamp(1, zone)) return 'Yesterday';
  // A bare day is a calendar value, not an instant in the reader's zone.
  return dateText('day', `${day}T12:00:00.000Z`, 'UTC');
};

/** Rows under a heading per reader day, in the order they came; `at` is each row's ISO time. */
export function byDay<T>(
  rows: T[],
  at: (row: T) => string,
  zone?: string,
): { title: string; data: T[] }[] {
  const days = new Map<string, T[]>();
  for (const row of rows) {
    const day = dayOf(new Date(at(row)), zone);
    const bucket = days.get(day);
    if (bucket) bucket.push(row);
    else days.set(day, [row]);
  }
  return [...days].map(([day, data]) => ({ title: dayLabel(day, zone), data }));
}

export const dayChoices = (count: number, zone?: string, today = dayStamp(0, zone)) =>
  Array.from({ length: count }, (_, back) => {
    const day = shift(today, -back);
    return { value: day, label: dayLabel(day, zone, today) };
  });

const wallAt = (instant: number, zone: string): number | null => {
  const parts = partsOf(new Date(instant), zone);
  return parts
    ? Date.UTC(
        Number(parts.year),
        Number(parts.month) - 1,
        Number(parts.day),
        Number(parts.hour),
        Number(parts.minute),
        Number(parts.second),
      )
    : null;
};

// Wall-clock offsets can change on either side of a requested local time. Validate candidates from
// both neighboring days so two valid answers for a repeated midnight sort to its first occurrence.
const wallTime = (wall: number, zone: string): number => {
  const offsets = new Set<number>();
  for (const sample of [wall - DAY_MS, wall, wall + DAY_MS]) {
    const shown = wallAt(sample, zone);
    if (shown !== null) offsets.add(shown - sample);
  }
  const candidates = [...offsets]
    .map((offset) => wall - offset)
    .filter((candidate) => wallAt(candidate, zone) === wall)
    .sort((a, b) => a - b);
  if (candidates[0] !== undefined) return candidates[0];

  // The prior day's offset puts a wholly skipped wall time after the gap, never at an invalid
  // prior-day wall. With no formatter parts at all, the nominal UTC candidate keeps the view alive.
  const [offset] = offsets;
  return offset === undefined ? wall : wall - offset;
};

/** The epoch millisecond of a day and hour (`00` through `23`) on the reader's calendar. */
export const instantAt = (day: string, hour: string, zone?: string): number => {
  const wall = Date.parse(`${day}T${hour}:00:00.000Z`);
  if (!zone || zone === 'UTC') return zone ? wall : new Date(`${day}T${hour}:00:00`).getTime();
  return wallTime(wall, zone);
};

/** The reader's day as an inclusive `from`/`to` window, however long that calendar day is. */
export const dayWindow = (day: string, zone?: string): { from: string; to: string } => ({
  from: new Date(instantAt(day, '00', zone)).toISOString(),
  to: new Date(instantAt(shift(day, 1), '00', zone) - 1).toISOString(),
});

export const hourOf = (when: Date, zone?: string): string =>
  partsOf(when, zone)?.hour ?? `${when.getHours()}`.padStart(2, '0');
