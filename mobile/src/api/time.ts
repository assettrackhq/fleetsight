/** The inclusive instant window a route expects for one local calendar day. */
export const dayWindow = (day: string): { from: string; to: string } => {
  const start = new Date(`${day}T00:00:00`);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(day) ||
    Number.isNaN(start.getTime()) ||
    start.getFullYear() !== Number(day.slice(0, 4)) ||
    start.getMonth() !== Number(day.slice(5, 7)) - 1 ||
    start.getDate() !== Number(day.slice(8, 10))
  ) {
    throw new Error('A day must be YYYY-MM-DD.');
  }
  // Calendar arithmetic, not 24 hours: build the next calendar midnight rather than retaining a
  // normalized 01:00 time from a previous midnight that did not exist.
  // A numeric Date constructor remaps 0000–0099 into 1900–1999; restore that validated year.
  const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 1);
  end.setFullYear(start.getFullYear());
  return { from: start.toISOString(), to: new Date(end.getTime() - 1).toISOString() };
};
