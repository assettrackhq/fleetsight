// The window around a moment that every clip, chart and search in the app asks the install for.

/** A window of `padS` seconds either side of a moment, as the ISO pair the routes take. */
export const around = (iso: string, padS: number): { from: string; to: string } => {
  const at = new Date(iso).getTime();
  return {
    from: new Date(at - padS * 1000).toISOString(),
    to: new Date(at + padS * 1000).toISOString(),
  };
};
