import { describe, expect, it } from 'vitest';
import type { BoardCounts, Unit } from '@/api';
import { CONSOLE_NAV, consoleCard } from './frame';
import { ACCOUNT, NAV } from './nav';

// Only the field the card reads.
const online = { id: 'u1', cameraHealth: { status: 'working', reasons: [] } } as unknown as Unit;
const quiet = {
  id: 'u2',
  cameraHealth: { status: 'attention', reasons: [] },
} as unknown as Unit;
const counts = (action_needed: number) => ({ action_needed, new: 0 }) as BoardCounts;

describe('consoleCard', () => {
  it('shows nothing until the fleet has loaded', () => {
    expect(consoleCard(null, counts(3))).toBeNull();
  });

  it('asks for a first unit before anything else', () => {
    expect(consoleCard([], counts(3))?.to).toBe('/settings/units');
  });

  it('puts tasks that need a person ahead of quiet cameras', () => {
    expect(consoleCard([quiet], counts(2))?.to).toBe('/events');
    expect(consoleCard([quiet], counts(0))?.to).toBe('/?status=cameras');
  });

  it('shows nothing when nothing needs a person', () => {
    expect(consoleCard([online], counts(0))).toBeNull();
  });
});

it('hands the frame the console’s own links and account page', () => {
  expect(CONSOLE_NAV.items).toBe(NAV);
  expect(CONSOLE_NAV.account).toBe(ACCOUNT);
  expect(CONSOLE_NAV.screenName('/settings/email')).toBe('Email templates');
});
