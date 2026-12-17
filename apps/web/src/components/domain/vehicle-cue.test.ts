import { afterEach, expect, it, vi } from 'vitest';
import { halt } from './vehicle-cue';

afterEach(() => {
  vi.unstubAllGlobals();
});

it('stops the dashes from the animated inner strip, not the road child', () => {
  const strip = {};
  const outer = { firstElementChild: strip };
  const classes = new Set(['cue-run', 'cue-start']);
  const props = new Map<string, string>();
  const road = {
    firstElementChild: outer,
    style: { setProperty: (name: string, value: string) => props.set(name, value) },
    classList: {
      add: (...names: string[]) => {
        for (const n of names) classes.add(n);
      },
      remove: (...names: string[]) => {
        for (const n of names) classes.delete(n);
      },
    },
  };
  vi.stubGlobal('getComputedStyle', (el: unknown) => ({
    translate: el === strip ? '0 18px' : 'none',
  }));

  halt(road as unknown as HTMLElement);

  expect(props.get('--from')).toBe('18px');
  expect(classes.has('cue-run')).toBe(false);
  expect(classes.has('cue-start')).toBe(false);
  expect(classes.has('cue-halt')).toBe(true);
});
