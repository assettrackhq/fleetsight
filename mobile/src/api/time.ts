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
  // Calendar arithmetic, not 24 hours: local midnight moves across both clock changes.
  const next = new Date(start);
  next.setDate(next.getDate() + 1);
  return { from: start.toISOString(), to: new Date(next.getTime() - 1).toISOString() };
};
