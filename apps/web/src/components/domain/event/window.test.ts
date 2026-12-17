import { describe, expect, it } from 'vitest';
import type { EventDetails } from '@/api';
import { endedAtOf, eventWindow, type Fix, positionAt } from './window';

const START = Date.parse('2026-03-10T09:00:00.000Z');
const iso = (ms: number) => new Date(ms).toISOString();

type Clip = { kind: string; startedAt: string; durationMs: number };
const details = (detail: unknown, media: Clip[] = []): EventDetails =>
  ({
    event: { occurredAt: iso(START), detail },
    media,
  }) as unknown as EventDetails;

const fix = (seconds: number, latitude: number, longitude: number): Fix => ({
  at: iso(START + seconds * 1000),
  position: { latitude, longitude, speed: 0 },
});

describe('endedAtOf', () => {
  it('keeps an endedAt that parses as an instant', () => {
    expect(endedAtOf({ endedAt: iso(START) })).toBe(iso(START));
  });

  it('drops an endedAt that is missing, not a string or not a date', () => {
    expect(endedAtOf({})).toBeUndefined();
    expect(endedAtOf(null)).toBeUndefined();
    expect(endedAtOf({ endedAt: 123 })).toBeUndefined();
    expect(endedAtOf({ endedAt: 'whenever' })).toBeUndefined();
  });
});

describe('eventWindow', () => {
  it('ends at the recorded end when the detail holds one', () => {
    const end = START + 120_000;
    const clip = { kind: 'clip', startedAt: iso(START), durationMs: 60_000 };
    expect(eventWindow(details({ endedAt: iso(end) }, [clip]))).toEqual({
      from: START,
      to: end,
    });
  });

  it('ignores an invalid endedAt and falls back to the clips', () => {
    const media = [
      { kind: 'clip', startedAt: iso(START - 10_000), durationMs: 5_000 },
      { kind: 'clip', startedAt: iso(START + 20_000), durationMs: 10_000 },
    ];
    expect(eventWindow(details({ endedAt: 'whenever' }, media))).toEqual({
      from: START - 10_000,
      to: START + 30_000,
    });
  });

  it('spans the first clip start to the last clip end', () => {
    const media = [
      { kind: 'clip', startedAt: iso(START + 20_000), durationMs: 10_000 },
      { kind: 'clip', startedAt: iso(START - 10_000), durationMs: 5_000 },
    ];
    expect(eventWindow(details({}, media))).toEqual({
      from: START - 10_000,
      to: START + 30_000,
    });
  });

  it('falls back to thirty seconds either side of the moment', () => {
    expect(eventWindow(details({}))).toEqual({
      from: START - 30_000,
      to: START + 30_000,
    });
  });
});

describe('positionAt', () => {
  const rows = [fix(0, 10, 20), fix(10, 20, 30), fix(20, 40, 50)];

  it('is null with no fixes', () => {
    expect(positionAt([], START + 5_000)).toBeNull();
  });

  it('holds the first position before the first fix', () => {
    expect(positionAt(rows, START - 5_000)).toEqual({ lat: 10, lon: 20 });
  });

  it('interpolates between the two fixes around the moment', () => {
    expect(positionAt(rows, START + 5_000)).toEqual({ lat: 15, lon: 25 });
  });

  it('lands on a fix exactly when the moment is that fix', () => {
    expect(positionAt(rows, START + 10_000)).toEqual({ lat: 20, lon: 30 });
  });

  it('holds the last position after the last fix', () => {
    expect(positionAt(rows, START + 30_000)).toEqual({ lat: 40, lon: 50 });
  });
});
