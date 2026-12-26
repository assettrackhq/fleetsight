import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test, vi } from 'vitest';
import { signInAfterJoin } from '@/invitation/handoff';
import { backChoice, ROUTES, type RouteHref, to } from './routes';

const app = fileURLToPath(new URL('../../app/', import.meta.url));
vi.hoisted(() => Object.assign(globalThis, { __DEV__: true }));
vi.mock('expo-secure-store', () => ({}));
const source = (file: string) => readFileSync(`${app}${file}`, 'utf8');

describe('destination registry', () => {
  for (const [name, route] of Object.entries(ROUTES)) {
    test(`${name} has a route file and consumes every declared parameter`, () => {
      expect(existsSync(`${app}${route.file}`)).toBe(true);
      const code = source(route.file);
      for (const parameter of route.parameters) {
        expect(code).toContain('useLocalSearchParams');
        expect(code).toMatch(
          new RegExp(`\\b${parameter}\\??:\\s*string|RouteParams\\[['"]${name}['"]\\]`),
        );
      }
      const native = route.file
        .split('/')
        .filter((segment) => !/^\([^)]+\)$/.test(segment))
        .join('/')
        .replace(/\.tsx$/, '')
        .replace(/(^|\/)index$/, '');
      expect(native || '/').toBe(route.pathname.slice(1) || '/');
    });
  }

  test('typed invitation handoff carries its token and a validated install origin', () => {
    const link: RouteHref<'join'> = to('join', { token: 'synthetic-link-token' });
    const signIn: RouteHref<'signIn'> = signInAfterJoin('https://fleet.example.com/');
    expect(link).toEqual({
      pathname: '/join/[token]',
      params: { token: 'synthetic-link-token' },
    });
    expect(signIn).toEqual(to('signIn', { base: 'https://fleet.example.com' }));
    expect(() => signInAfterJoin('not-an-install')).toThrow();
  });

  test('typed links carry unit, local day and camera channel inputs', () => {
    expect(to('unit', { id: 'unit-7' })).toEqual({
      pathname: '/unit/[id]',
      params: { id: 'unit-7' },
    });
    expect(to('track', { id: 'unit-7', day: '2026-12-25' })).toEqual({
      pathname: '/unit/[id]/track',
      params: { id: 'unit-7', day: '2026-12-25' },
    });
    expect(
      to('trip', {
        id: 'unit-7',
        day: '2026-12-25',
        begin: '2026-12-24T23:45:00.000Z',
      }),
    ).toEqual({
      pathname: '/unit/[id]/trip',
      params: {
        id: 'unit-7',
        day: '2026-12-25',
        begin: '2026-12-24T23:45:00.000Z',
      },
    });
    expect(to('live', { id: 'unit-7', channel: '2' })).toEqual({
      pathname: '/unit/[id]/live',
      params: { id: 'unit-7', channel: '2' },
    });
    expect(to('recordings', { id: 'unit-7', day: '2026-12-25' })).toEqual({
      pathname: '/unit/[id]/recordings',
      params: { id: 'unit-7', day: '2026-12-25' },
    });
    expect(to('drivers')).toEqual({ pathname: '/more/drivers' });
    // @ts-expect-error a unit destination cannot omit its ID
    void (() => to('unit'));
    expect(to('videos', { shelf: 'pulled' })).toEqual({
      pathname: '/videos',
      params: { shelf: 'pulled' },
    });

    expect(to('events', {})).toEqual({ pathname: '/events' });
    expect(to('events', { units: 'unit-7,unit-8', review: 'in_review' })).toEqual({
      pathname: '/events',
      params: { units: 'unit-7,unit-8', review: 'in_review' },
    });
    expect(to('reports')).toEqual({ pathname: '/more/reports' });
    expect(to('report', { id: 'r1' })).toEqual({
      pathname: '/more/report/[id]',
      params: { id: 'r1' },
    });
  });

  test('Back pops a pushed route and replaces a cold link with its owner', () => {
    const event = to('event', { id: 'event-9' });
    expect(backChoice(true, event)).toEqual({ action: 'pop' });
    expect(backChoice(false, event)).toEqual({ action: 'replace', href: event });
  });
});

describe('native navigation ownership', () => {
  test('the four existing tabs keep their order and More is fifth', () => {
    const layout = source('(app)/_layout.tsx');
    const tabs = [...layout.matchAll(/NativeTabs\.Trigger name="([^"]+)"/g)].map(
      (match) => match[1],
    );
    expect(tabs).toEqual(['(fleet)', '(queue)', '(find)', '(videos)', '(more)']);
    expect(layout).toContain('NativeTabs.Trigger.Badge');
  });

  test('Pulled is a composed shelf, not a route destination', () => {
    expect(existsSync(`${app}(app)/(videos)/Pulled.tsx`)).toBe(false);
    expect(existsSync(fileURLToPath(new URL('../media/Pulled.tsx', import.meta.url)))).toBe(true);
  });

  test('an unknown link has an explanation and a working way home', () => {
    expect(existsSync(`${app}+not-found.tsx`)).toBe(true);
    const missing = source('+not-found.tsx');
    expect(missing).toContain('This destination is not part of the app.');
    expect(missing).toContain("router.replace(to('fleet'))");
  });
});
