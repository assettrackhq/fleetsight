// Dates, distances and durations as a phone shows them. `Intl` does the work; nothing here is a
// table of month names.

export const time = (iso: string): string =>
  new Date(iso).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });

export const dateTime = (iso: string): string =>
  new Date(iso).toLocaleString(undefined, {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });

export const dayLabel = (day: string, today = dayStamp(0)): string => {
  if (day === today) return 'Today';
  if (day === dayStamp(1)) return 'Yesterday';
  return new Date(`${day}T12:00:00Z`).toLocaleDateString(undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });
};

/** `YYYY-MM-DD` in the phone's own zone, which is what the day routes take. */
export const dayOf = (when: Date): string => {
  const month = `${when.getMonth() + 1}`.padStart(2, '0');
  const day = `${when.getDate()}`.padStart(2, '0');
  return `${when.getFullYear()}-${month}-${day}`;
};

/** Rows under a heading per day, in the order they came; `at` is each row's ISO time. */
export function byDay<T>(rows: T[], at: (row: T) => string): { title: string; data: T[] }[] {
  const days = new Map<string, T[]>();
  for (const row of rows) {
    const day = dayOf(new Date(at(row)));
    const bucket = days.get(day);
    if (bucket) bucket.push(row);
    else days.set(day, [row]);
  }
  return [...days].map(([day, data]) => ({ title: dayLabel(day), data }));
}

// Calendar arithmetic, not milliseconds: a day with a clock change is 23 or 25 hours long.
export const dayStamp = (back: number): string => {
  const when = new Date();
  when.setDate(when.getDate() - back);
  return dayOf(when);
};

/** The last `count` days, today first, labelled against `today` so the caller decides when it ends. */
export const dayChoices = (count: number, today = dayStamp(0)) =>
  Array.from({ length: count }, (_, back) => {
    const day = dayStamp(back);
    return { value: day, label: dayLabel(day, today) };
  });

/** How long ago, in the one unit that is worth saying out loud. */
export const since = (iso: string | null): string => {
  if (!iso) return 'never';
  const ms = Date.now() - new Date(iso).getTime();
  if (ms < 60_000) return 'just now';
  const minutes = Math.round(ms / 60_000);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} h ago`;
  return `${Math.round(hours / 24)} d ago`;
};

export const duration = (ms: number): string => {
  const minutes = Math.round(ms / 60_000);
  // A clip is seconds long, and a reviewer reading "0 min" learns nothing about it.
  if (ms < 60_000) return `${Math.round(ms / 1000)} s`;
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return `${hours} h ${minutes % 60} min`;
};

export const km = (value: number): string => `${value.toFixed(value < 10 ? 1 : 0)} km`;
export const kmh = (value: number): string => `${Math.round(value)} km/h`;

export const bytes = (value: number): string => {
  const steps = ['B', 'kB', 'MB', 'GB', 'TB'];
  let left = value;
  let step = 0;
  while (left >= 1000 && step < steps.length - 1) {
    left /= 1000;
    step += 1;
  }
  return `${left.toFixed(left < 10 && step > 0 ? 1 : 0)} ${steps[step]}`;
};
