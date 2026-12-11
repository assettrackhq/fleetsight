// Reading one number out of an interval's metrics blob, which the engine fills per calculator.
// Here and not in a route, because the reports, the trip list and the agent all read them.

/** A calculator whose counter did not fire leaves the key out, so a missing name reads as zero. */
export function counter(metrics: unknown, name: string): number {
  if (typeof metrics !== 'object' || metrics === null) return 0;
  const value = (metrics as Record<string, unknown>)[name];
  return typeof value === 'number' ? value : 0;
}
