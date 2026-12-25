import { m } from '@/paraglide/messages.js';

export function dayLabel(day: number) {
  return (
    [
      m.timealerts_term_monday,
      m.timealerts_term_tuesday,
      m.timealerts_term_wednesday,
      m.timealerts_term_thursday,
      m.timealerts_term_friday,
      m.timealerts_term_saturday,
      m.timealerts_term_sunday,
    ][day - 1]?.() ?? ''
  );
}

/** Never parses a snapshot as a host/browser local date: it is a human local wall, not an instant. */
export function wallDate(wall: string) {
  const [date, time] = wall.split('T');
  return `${date} ${time}`;
}

export function nextDate(instant: string, zone: string) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: zone,
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(instant));
}
