import { expect, it } from 'vitest';
import type { Unit } from '@/api';
import { easeTarget } from './fleet-played';
import { markerButton } from './fleet-repaint';

type Fake = {
  attrs: Map<string, string>;
  tabIndex: number;
  onclick: (() => void) | null;
  onkeydown: ((event: { key: string; preventDefault: () => void }) => void) | null;
  getAttribute(name: string): string | null;
  setAttribute(name: string, value: string): void;
};

function fake(): Fake {
  const attrs = new Map<string, string>();
  return {
    attrs,
    tabIndex: -1,
    onclick: null,
    onkeydown: null,
    getAttribute: (name: string) => attrs.get(name) ?? null,
    setAttribute: (name: string, value: string) => void attrs.set(name, value),
  };
}

it('makes a marker a keyboard button that runs the latest action', () => {
  const el = fake();
  const calls: string[] = [];
  markerButton(el as unknown as HTMLElement, 'Select A', () => calls.push('a'));
  expect(el.getAttribute('role')).toBe('button');
  expect(el.tabIndex).toBe(0);
  expect(el.getAttribute('aria-label')).toBe('Select A');
  el.onclick?.();
  let prevented = 0;
  const key = (k: string) => el.onkeydown?.({ key: k, preventDefault: () => (prevented += 1) });
  key('Enter');
  key(' ');
  key('Escape');
  expect(calls).toEqual(['a', 'a', 'a']);
  expect(prevented).toBe(2);
  markerButton(el as unknown as HTMLElement, 'Select B', () => calls.push('b'));
  expect(el.getAttribute('aria-label')).toBe('Select B');
  el.onclick?.();
  key('Enter');
  expect(calls).toEqual(['a', 'a', 'a', 'b', 'b']);
});

it('waits for the chosen unit to load, then eases to it once', () => {
  const units = [{ id: 'a' }, { id: 'b' }] as Unit[];
  expect(easeTarget('a', [] as Unit[], null)).toBeNull();
  expect(easeTarget('a', units, null)?.id).toBe('a');
  expect(easeTarget('a', units, 'a')).toBeNull();
  expect(easeTarget('b', units, 'a')?.id).toBe('b');
  expect(easeTarget(null, units, null)).toBeNull();
});
