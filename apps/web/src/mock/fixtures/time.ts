export const MIN = 60_000;

export const HOUR = 60 * MIN;

export const DAY = 24 * HOUR;

export const START = Date.now();

export const back = (ms: number) => new Date(START - ms).toISOString();
export const ahead = (ms: number) => new Date(START + ms).toISOString();

export const ymd = (ms: number) => new Date(START - ms).toISOString().slice(0, 10);

export const pick = <T>(list: T[], i: number): T => list[i % list.length]!;
