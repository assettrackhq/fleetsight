// localStorage that never throws — private mode and blocked storage must not break the app.
import { useState } from 'react';

export function readLocal<T extends string>(key: string, fallback: T): T {
  try {
    return (localStorage.getItem(key) as T | null) ?? fallback;
  } catch {
    return fallback;
  }
}

export function writeLocal(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* nothing to do: the in-memory state is still correct */
  }
}

export interface Codec<T> {
  decode: (raw: string) => T;
  encode: (value: T) => string;
}

export const onOff: Codec<boolean> = {
  decode: (raw) => raw === '1',
  encode: (on) => (on ? '1' : '0'),
};

export const commaList: Codec<string[]> = {
  decode: (raw) => (raw ? raw.split(',') : []),
  encode: (list) => list.join(','),
};

/** Things shown in an order of a person's choosing, each on or off. */
export type Shown<K extends string> = { key: K; on: boolean }[];

/** Saved as `key:1,key:0` in order; a key the browser has not seen yet joins at the end, on. */
export function shownCodec<K extends string>(keys: readonly K[]): Codec<Shown<K>> {
  return {
    decode: (raw) => {
      const saved: Shown<K> = [];
      for (const part of raw.split(',')) {
        const [key, on] = part.split(':');
        const known = keys.find((k) => k === key);
        if (known && !saved.some((s) => s.key === known))
          saved.push({ key: known, on: on !== '0' });
      }
      const missing = keys.filter((key) => !saved.some((s) => s.key === key));
      return [...saved, ...missing.map((key) => ({ key, on: true }))];
    },
    encode: (list) => list.map((s) => `${s.key}:${s.on ? 1 : 0}`).join(','),
  };
}

/**
 * `part`, some of `all` rearranged, put back into it: what was left out keeps its place and its
 * check, so a list that shows less than everything does not lose the rest.
 */
export function mergeShown<K extends string>(all: Shown<K>, part: Shown<K>): Shown<K> {
  const rest = [...part];
  return all.map((one) => (part.some((p) => p.key === one.key) ? (rest.shift() ?? one) : one));
}

/** State that outlives the page: read from `key`, written back on every set. */
export function usePersisted<T>(key: string, fallback: string, codec: Codec<T>) {
  const [stored, setStored] = useState(() => ({
    key,
    value: codec.decode(readLocal(key, fallback)),
  }));
  const current =
    stored.key === key ? stored : { key, value: codec.decode(readLocal(key, fallback)) };
  if (current !== stored) setStored(current);
  const set = (next: T) => {
    setStored({ key, value: next });
    writeLocal(key, codec.encode(next));
  };
  return [current.value, set] as const;
}
