const one = (value: string | string[] | undefined) => (typeof value === 'string' ? value : null);

const canonicalDay = (day: string) => {
  const start = new Date(`${day}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(start.getTime())) return false;
  return (
    start.getUTCFullYear() === Number(day.slice(0, 4)) &&
    start.getUTCMonth() === Number(day.slice(5, 7)) - 1 &&
    start.getUTCDate() === Number(day.slice(8, 10))
  );
};

export const dayParam = (
  value: string | string[] | undefined,
  _choices: string[],
  today: string,
) => {
  const requested = one(value);
  // A linked event may predate the compact picker; the route remains the authority for that day.
  return requested && canonicalDay(requested) ? requested : today;
};

export const channelParam = (value: string | string[] | undefined, channels: number[]) => {
  const requested = one(value);
  return requested && /^\d+$/.test(requested) && channels.includes(Number(requested))
    ? requested
    : null;
};
