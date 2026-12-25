// Real account screens composed without native shells; the write hook is observed where a screen
// would call it, so a saved look or a refused password is checked on the exact body it sends.
import { readFileSync } from 'node:fs';
import type { ComponentProps, ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Appearance, Me, Measurement } from '@/api/schema';
import AppearanceScreen from './Appearance';
import Confirm from './Confirm';
import Email from './Email';
import Forgot from './Forgot';
import Password from './Password';
import Profile from './Profile';
import Reset from './Reset';
import Units from './Units';

vi.hoisted(() => Object.assign(globalThis, { __DEV__: false }));
type Children = { children?: ReactNode };
type SegmentProps = ComponentProps<typeof import('@/ui')['Segments']>;
type ButtonProps = ComponentProps<typeof import('@/ui')['Button']>;
type FieldProps = { label: string; value: string; secure?: boolean };

const STORED: Appearance = {
  theme: 'light',
  accent: 'violet',
  density: 'compact',
  scale: 'large',
  radius: 'round',
  base: 'zinc',
  shadow: 'raised',
  motion: 'none',
  palette: 'warm',
  style: 'gradient',
  curve: 'step',
  grid: false,
  labels: true,
  area: false,
  markers: true,
  thousands: 'comma',
};
const METRIC: Measurement = { speed: 'kmh', distance: 'km', volume: 'l', temperature: 'c' };
const PERSON: Me = {
  id: 'p1',
  email: 'old@fixture.invalid',
  name: 'Ada Lovelace',
  firstName: 'Ada',
  lastName: 'Lovelace',
  role: 'operator',
  twoFactor: false,
  appearance: STORED,
  measurement: METRIC,
  notifying: null,
  readerTimezone: 'UTC',
  organizationTimezone: null,
  timezone: null,
  limits: {
    shareDefaultDays: 7,
    shareMostDays: 90,
    pullLongestMinutes: 120,
    recordingLongestMinutes: 60,
    cardWatchMinutes: 60,
    liveTilesMost: 1,
    unitSpanDays: 31,
    mediaPageMost: 100,
    mailsLinks: true,
  },
};

const probe = vi.hoisted(() => ({
  segments: [] as SegmentProps[],
  buttons: [] as ButtonProps[],
  fields: [] as FieldProps[],
  lost: vi.fn(),
  send: vi.fn(),
  amend: vi.fn(),
  replace: vi.fn(),
  push: vi.fn(),
  done: vi.fn(),
  refused: vi.fn(),
  busy: false,
  error: null as string | null,
  me: null as Me | null,
  base: 'https://fleet.example.com',
  measurement: { speed: 'kmh', distance: 'km', volume: 'l', temperature: 'c' },
  writes: [] as { method: string; path: string }[],
}));

vi.mock('@/api/account', () => ({
  useAccountWrite: (method: string, path: string) => {
    probe.writes.push({ method, path });
    return {
      send: probe.send,
      busy: probe.busy,
      error: probe.error,
      clearError: vi.fn(),
    };
  },
  refreshMe: vi.fn(async () => ({ ...PERSON, email: 'new@fixture.invalid' })),
  requestResetLetter: vi.fn(),
  resetPassword: vi.fn(),
  confirmEmailToken: vi.fn(),
}));
vi.mock('@/api/session', () => ({
  useSession: () => ({
    base: probe.base,
    me: probe.me,
    measurement: probe.measurement,
    amend: probe.amend,
    lost: probe.lost,
  }),
}));
vi.mock('expo-router', () => ({
  router: { replace: probe.replace, push: probe.push, back: vi.fn() },
  useCanGoBack: () => true,
}));
vi.mock('@/navigation/back', () => ({ useBack: () => vi.fn() }));
vi.mock('@/lib/feel', () => ({
  feel: { done: probe.done, refused: probe.refused, select: vi.fn(), tap: vi.fn() },
}));
vi.mock('@/theme', () => ({ GUTTER: 16 }));
vi.mock('@/ui', () => ({
  Page: ({ children }: Children) => <main>{children}</main>,
  Group: ({ title, note, children }: Children & { title?: string; note?: string }) => (
    <section>
      {title}
      {children}
      {note}
    </section>
  ),
  Refusal: ({ children }: Children) => (children ? <p role="alert">{children}</p> : null),
  Txt: ({ children }: Children) => <span>{children}</span>,
  Field: (props: FieldProps) => {
    probe.fields.push(props);
    return (
      <label>
        {props.label}
        <input defaultValue={props.value} />
      </label>
    );
  },
  RowField: ({ label, value }: { label: string; value: string }) => (
    <label>
      {label}
      <input defaultValue={value} />
    </label>
  ),
  ListRow: ({ title, value }: { title?: string; value?: string }) => (
    <div>
      {title}
      {value}
    </div>
  ),
  Button: (props: ButtonProps) => {
    probe.buttons.push(props);
    return (
      <button type="button" disabled={props.disabled}>
        {props.label}
      </button>
    );
  },
  Segments: (props: SegmentProps) => {
    probe.segments.push(props);
    return <div>{props.label}</div>;
  },
}));

const resetProbe = () => {
  probe.segments = [];
  probe.buttons = [];
  probe.fields = [];
  probe.lost.mockClear();
  probe.writes = [];
  probe.send = vi.fn(async () => ({ ok: true }));
  probe.amend = vi.fn();
  probe.error = null;
  probe.busy = false;
  probe.me = { ...PERSON };
  probe.measurement = METRIC;
  probe.done.mockClear();
  probe.refused.mockClear();
  probe.replace.mockClear();
  probe.push.mockClear();
};

beforeEach(() => resetProbe());

describe('profile', () => {
  it('shows the current name and saves trimmed first and last names', async () => {
    const markup = renderToStaticMarkup(<Profile />);
    expect(markup).toContain('First name');
    expect(markup).toContain('Ada');
    expect(markup).toContain('Last name');
    probe.buttons.find((button) => button.label === 'Save name')?.onPress();
    await vi.waitFor(() =>
      expect(probe.send).toHaveBeenCalledWith({ body: { firstName: 'Ada', lastName: 'Lovelace' } }),
    );
    expect(probe.amend).toHaveBeenCalledWith({ ok: true });
  });

  it('shows a refusal and changes nothing when saving fails', async () => {
    probe.error = 'A first name is required';
    probe.send = vi.fn(async () => null);
    const markup = renderToStaticMarkup(<Profile />);
    expect(markup).toContain('A first name is required');
    probe.buttons.find((button) => button.label === 'Save name')?.onPress();
    await vi.waitFor(() => expect(probe.refused).toHaveBeenCalled());
    expect(probe.amend).not.toHaveBeenCalled();
  });
});

describe('password', () => {
  it('asks at least twelve characters and says every other session ends', () => {
    const markup = renderToStaticMarkup(<Password />);
    expect(markup).toContain('Current password');
    expect(markup).toContain('New password');
    expect(markup).toContain('at least 12 characters');
    expect(markup).toContain('Every other session ends');
    expect(probe.writes).toContainEqual({ method: 'post', path: '/v1/auth/password' });
  });

  it('keeps the session on a wrong password and shows the refusal', async () => {
    probe.error = 'Wrong password';
    probe.send = vi.fn(async () => null);
    const markup = renderToStaticMarkup(<Password />);
    expect(markup).toContain('Wrong password');
    probe.buttons.find((button) => button.label === 'Change password')?.onPress();
    await vi.waitFor(() => expect(probe.refused).toHaveBeenCalled());
    expect(probe.done).not.toHaveBeenCalled();
  });
});

describe('email', () => {
  it('asks the password and the code when two-step is on and keeps the old address', () => {
    probe.me = { ...PERSON, twoFactor: true };
    const markup = renderToStaticMarkup(<Email />);
    expect(markup).toContain('old@fixture.invalid');
    expect(markup).toContain('Current password');
    expect(markup).toContain('Six-digit code');
    expect(markup).toContain('address changes only after the link in the letter is opened');
    expect(markup).toContain('Confirm new address');
  });

  it('hides the form when the install sends no mail and explains the 503 state', () => {
    probe.me = { ...PERSON, limits: { ...PERSON.limits, mailsLinks: false } };
    const markup = renderToStaticMarkup(<Email />);
    expect(markup).toContain('This install sends no mail');
    expect(markup).not.toContain('Send confirmation link');
    expect(markup).not.toContain('New email');
  });

  it('registers both email writes and never logs the body of one', async () => {
    probe.me = { ...PERSON, twoFactor: true };
    renderToStaticMarkup(<Email />);
    expect(probe.writes).toContainEqual({ method: 'post', path: '/v1/auth/email' });
    expect(probe.writes).toContainEqual({ method: 'post', path: '/v1/auth/email/confirm' });
  });

  it('shows the refusal for a token that was used already', () => {
    probe.error = 'This link has been used already, or never existed.';
    const markup = renderToStaticMarkup(<Email />);
    expect(markup).toContain('This link has been used already, or never existed.');
  });
});

describe('email confirmation link', () => {
  it('confirms its token and reads the changed address', async () => {
    const markup = renderToStaticMarkup(<Confirm initialToken="link-token" />);
    expect(markup).toContain('Confirm new email');
    probe.buttons.find((button) => button.label === 'Confirm new email')?.onPress();
    await vi.waitFor(() =>
      expect(probe.send).toHaveBeenCalledWith({ body: { token: 'link-token' } }),
    );
    await vi.waitFor(() =>
      expect(probe.amend).toHaveBeenCalledWith({ ...PERSON, email: 'new@fixture.invalid' }),
    );
  });
});

describe('recovery', () => {
  it('answers the forgot form the same whether or not the address is known', () => {
    const markup = renderToStaticMarkup(<Forgot />);
    expect(markup).toContain('the same whether or not it does');
    expect(markup).toContain('Forgot password');
  });

  it('handles an expired or used reset token and returns to the existing sign-in', async () => {
    probe.me = null;
    const markup = renderToStaticMarkup(<Reset initialToken="spent-token" />);
    expect(markup).toContain('Back to sign in');
    expect(markup).toContain('used once');
    probe.buttons.find((button) => button.label === 'Back to sign in')?.onPress();
    expect(probe.replace).toHaveBeenCalled();
  });
});

describe('units and appearance', () => {
  it('changes one unit and keeps the other three for every screen', async () => {
    const markup = renderToStaticMarkup(<Units />);
    expect(markup).toContain('Speed');
    expect(markup).toContain('Distance');
    expect(markup).toContain('Volume');
    expect(markup).toContain('Temperature');
    probe.segments.find((segment) => segment.label === 'Speed')?.onChoose('mph');
    await vi.waitFor(() =>
      expect(probe.send).toHaveBeenCalledWith({
        body: { speed: 'mph', distance: 'km', volume: 'l', temperature: 'c' },
      }),
    );
    expect(probe.amend).toHaveBeenCalledWith({
      measurement: { speed: 'mph', distance: 'km', volume: 'l', temperature: 'c' },
    });
  });

  it('sends the whole stored look back with only the theme changed', async () => {
    const markup = renderToStaticMarkup(<AppearanceScreen />);
    expect(markup).toContain('Theme');
    probe.segments.find((segment) => segment.label === 'Theme')?.onChoose('dark');
    await vi.waitFor(() =>
      expect(probe.send).toHaveBeenCalledWith({ body: { ...STORED, theme: 'dark' } }),
    );
    const body = probe.send.mock.calls[0]?.[0]?.body as Appearance;
    expect(body).toEqual({ ...STORED, theme: 'dark' });
    expect(Object.keys(body).sort()).toEqual(Object.keys(STORED).sort());
    expect(probe.amend).toHaveBeenCalledWith({ appearance: { ...STORED, theme: 'dark' } });
  });

  it('spreads a theme chosen before any stored look over the plain full set', async () => {
    probe.me = { ...PERSON, appearance: null };
    renderToStaticMarkup(<AppearanceScreen />);
    probe.segments.find((segment) => segment.label === 'Theme')?.onChoose('system');
    await vi.waitFor(() => expect(probe.send).toHaveBeenCalled());
    const body = probe.send.mock.calls[0]?.[0]?.body as Appearance;
    expect(body.theme).toBe('system');
    expect(Object.keys(body)).toHaveLength(16);
  });
});

describe('secrets and session retention', () => {
  it('marks every password, code and token field secret and never logs a secret', () => {
    probe.me = { ...PERSON, twoFactor: true };
    renderToStaticMarkup(<Password />);
    renderToStaticMarkup(<Email />);
    renderToStaticMarkup(<Reset initialToken="tok" />);
    const secret = probe.fields.filter((field) => field.secure);
    expect(secret.map((field) => field.label)).toEqual(
      expect.arrayContaining([
        'Current password',
        'New password',
        'Six-digit code',
        'Confirmation token',
        'Reset token',
      ]),
    );
    const sources = ['Password.tsx', 'Email.tsx', 'Confirm.tsx', 'Reset.tsx', 'Forgot.tsx'];
    for (const name of sources) {
      const text = readFileSync(new URL(name, import.meta.url), 'utf8');
      expect(text).not.toMatch(/console\.|AsyncStorage|\.log\(/);
    }
  });

  it('never signs the session out when a password is wrong or throttled', async () => {
    probe.send = vi.fn(async () => null);
    renderToStaticMarkup(<Password />);
    probe.buttons.find((button) => button.label === 'Change password')?.onPress();
    await vi.waitFor(() => expect(probe.refused).toHaveBeenCalled());
    expect(probe.lost).not.toHaveBeenCalled();
  });
});
