/** Numeric day, month and year in the locale's order; the console writes every date en-GB, so that is the default. */
const numeric = (locale?: string) =>
  new Intl.DateTimeFormat(locale, { day: '2-digit', month: '2-digit', year: 'numeric' });

export const typedDay = (day: Date, locale = 'en-GB'): string => numeric(locale).format(day);

/**
 * A day typed in the order `typedDay` writes it, any separators. Anything short of a whole real day
 * (a two-digit year, the 31st of November) is undefined, so a half-typed date never moves a range.
 */
export function parseTyped(text: string, locale = 'en-GB'): Date | undefined {
  const order = numeric(locale)
    .formatToParts(new Date(2000, 0, 2))
    .map((part) => part.type)
    .filter((type) => type === 'day' || type === 'month' || type === 'year');
  const parts = text.match(/\d+/g);
  if (parts?.length !== 3 || order.length !== 3) return undefined;
  const at = (type: string) => parts[order.indexOf(type as (typeof order)[number])] ?? '';
  if (at('year').length !== 4) return undefined;
  const [y, m, d] = [Number(at('year')), Number(at('month')), Number(at('day'))];
  const day = new Date(y, m - 1, d);
  return day.getFullYear() === y && day.getMonth() === m - 1 && day.getDate() === d
    ? day
    : undefined;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** A day as "YYYY-MM-DD" in the local calendar, the value a date field holds. */
export function formatDay(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
