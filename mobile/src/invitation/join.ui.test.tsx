import { createElement, forwardRef, type ReactElement, type ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import JoinInvitation from '../../app/join/[token]';
import SignIn from '../../app/sign-in';
import { ApiError } from '../api/client';
import { signInAfterJoin } from './handoff';
import { INVITATION_REFUSAL } from './join';

vi.hoisted(() => Object.assign(globalThis, { __DEV__: true }));

const TOKEN = 'fixture-secret-invitation-token';
const PASSWORD = 'fixture-secret-password';
const BASE = 'https://fleet.example.com';
const probe = vi.hoisted(() => ({
  params: {} as Record<string, string>,
  phase: 'out',
  base: '',
  me: null as { name: string; email: string } | null,
  trouble: null as string | null,
  retry: vi.fn(),
  join: vi.fn(),
  signIn: vi.fn(),
  signOut: vi.fn(),
  replace: vi.fn(),
  back: vi.fn(),
  saved: vi.fn(),
  writes: vi.fn(),
  logs: [] as unknown[],
  fields: [] as Array<{
    label: string;
    value: string;
    secure?: boolean;
    onChangeText: (value: string) => void;
  }>,
  buttons: [] as Array<{ label: string; disabled?: boolean; onPress?: () => void }>,
  hasHistory: true,
}));

vi.mock('expo-router', () => ({
  router: { back: probe.back, replace: probe.replace },
  useLocalSearchParams: () => probe.params,
  useCanGoBack: () => probe.hasHistory,
  Redirect: () => null,
}));
vi.mock('expo-secure-store', () => ({
  getItemAsync: probe.saved,
  setItemAsync: probe.writes,
  deleteItemAsync: vi.fn(),
}));
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
vi.mock('react-native', () => {
  const box = forwardRef((props: object, ref) => createElement('div', { ...props, ref }));
  return {
    KeyboardAvoidingView: box,
    ScrollView: box,
    View: box,
    Platform: { OS: 'ios' },
    StyleSheet: { hairlineWidth: 0.5 },
    useColorScheme: () => 'light',
  };
});
vi.mock('@/api/session', () => ({
  lastInstall: probe.saved,
  useSession: () => ({
    phase: probe.phase,
    base: probe.base,
    me: probe.me,
    trouble: probe.trouble,
    retry: probe.retry,
    signOut: probe.signOut,
    signIn: probe.signIn,
  }),
}));
vi.mock('@/lib/feel', () => ({ feel: { refused: vi.fn() } }));
vi.mock('@/theme', async (actual) => ({
  ...(await actual<typeof import('@/theme')>()),
  useTheme: () => ({ c: { background: '#ffffff' } }),
}));
vi.mock('@/ui', () => ({
  Busy: ({ label }: { label: string }) => <span>{label}</span>,
  Icon: () => null,
  Txt: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
  Refusal: ({ children }: { children?: ReactNode }) => <span>{children ?? ''}</span>,
  Field: (field: { label: string; value: string; secure?: boolean }) => {
    probe.fields.push(field as (typeof probe.fields)[number]);
    return <input aria-label={field.label} type={field.secure ? 'password' : 'text'} />;
  },
  Empty: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
  Button: (button: { label: string; onPress?: () => void; disabled?: boolean }) => {
    probe.buttons.push(button);
    return <button type="button">{button.label}</button>;
  },
}));
vi.mock('./join', async (original) => ({
  ...(await original<typeof import('./join')>()),
  joinInstall: probe.join,
}));

const render = async (screen: ReactElement) => {
  let view!: ReactTestRenderer;
  await act(async () => {
    view = create(screen);
  });
  return view;
};
const joinScreen = () => render(<JoinInvitation />);
const field = (label: string) => probe.fields.findLast((item) => item.label === label);
const button = (label: string) => probe.buttons.findLast((item) => item.label === label);
const type = async (label: string, value: string) => {
  await act(async () => field(label)?.onChangeText(value));
};
const fill = async () => {
  await type('Name', 'Nina Example');
  await type('Password', PASSWORD);
};
const press = async (label: string) => {
  await act(async () => {
    button(label)?.onPress?.();
    await Promise.resolve();
  });
};

beforeEach(() => {
  probe.logs = [];
  for (const method of ['debug', 'info', 'log', 'warn', 'error'] as const) {
    vi.spyOn(console, method).mockImplementation((...args) => probe.logs.push(args));
  }
  probe.params = { token: TOKEN };
  probe.phase = 'out';
  probe.base = BASE;
  probe.me = null;
  probe.trouble = null;
  probe.retry.mockReset();
  probe.retry.mockResolvedValue(undefined);
  probe.saved.mockResolvedValue('');
  probe.join.mockReset();
  probe.signIn.mockReset();
  probe.signOut.mockReset();
  probe.replace.mockReset();
  probe.back.mockReset();
  probe.writes.mockReset();
  probe.fields = [];
  probe.buttons = [];
  probe.hasHistory = true;
});
afterEach(() => vi.restoreAllMocks());

describe('invitation join', () => {
  it('retries failed session restoration without losing the invitation route', async () => {
    probe.phase = 'starting';
    probe.trouble = 'The saved install could not be reached.';
    await joinScreen();
    await press('Try again');
    expect(probe.retry).toHaveBeenCalledOnce();
    expect(probe.join).not.toHaveBeenCalled();
  });

  it('returns a cold-opened signed-in invitation to the fleet on cancel', async () => {
    probe.phase = 'in';
    probe.hasHistory = false;
    await joinScreen();
    await press('Cancel');
    expect(probe.replace).toHaveBeenCalledWith({ pathname: '/' });
    expect(probe.back).not.toHaveBeenCalled();
    expect(probe.join).not.toHaveBeenCalled();
  });

  it('lets a fresh signed-out device choose an install or leave without sending a join', async () => {
    probe.base = '';
    const view = await joinScreen();
    expect(JSON.stringify(view.toJSON())).toContain('No validated install address is available.');
    expect(button('Join')?.disabled).toBe(true);
    await press('Choose install');
    expect(probe.replace).toHaveBeenCalledWith({ pathname: '/sign-in' });
    await press('Cancel');
    expect(probe.back).toHaveBeenCalledOnce();
    probe.hasHistory = false;
    await act(async () => view.unmount());
    await joinScreen();
    await press('Cancel');
    expect(probe.replace).toHaveBeenLastCalledWith({ pathname: '/' });
    expect(probe.join).not.toHaveBeenCalled();
    expect(probe.writes).not.toHaveBeenCalled();
  });

  it('validates the form, sends one anonymous join and routes without signing in', async () => {
    probe.join.mockResolvedValue({ ok: true });
    const view = await joinScreen();
    expect(button('Join')?.disabled).toBe(true);
    expect(JSON.stringify(view.toJSON())).toContain(BASE);
    await type('Name', 'Nina Example');
    await type('Password', 'short');
    expect(button('Join')?.disabled).toBe(true);
    await type('Password', PASSWORD);
    expect(button('Join')?.disabled).toBe(false);
    await press('Join');
    expect(probe.join).toHaveBeenCalledOnce();
    const args = probe.join.mock.calls[0];
    expect(args?.[0]).toBe(BASE);
    expect(args?.[1] === TOKEN).toBe(true);
    expect(args?.[2]).toBe('Nina Example');
    expect(args?.[3] === PASSWORD).toBe(true);
    expect(probe.replace).toHaveBeenCalledWith({ pathname: '/sign-in', params: { base: BASE } });
    expect(probe.signIn).not.toHaveBeenCalled();
    expect(probe.signOut).not.toHaveBeenCalled();
    expect(screenHasNoFixtureSecrets(view)).toBe(true);
  });

  it.each(['malformed', 'used', 'expired'])('keeps the name after a %s token refusal', async () => {
    probe.join.mockRejectedValue(new ApiError(400, 'Server diagnostic must not be shown'));
    const view = await joinScreen();
    await fill();
    await press('Join');
    expect(field('Name')?.value).toBe('Nina Example');
    expect(button('Join')?.disabled).toBe(false);
    expect(JSON.stringify(view.toJSON())).toContain(INVITATION_REFUSAL);
    expect(JSON.stringify(view.toJSON())).not.toContain('Server diagnostic');
    expect(screenHasNoFixtureSecrets(view)).toBe(true);
  });

  it('allows another attempt after connection loss and does not repeat while busy', async () => {
    const pending = Promise.withResolvers<{ ok: true }>();
    probe.join.mockReturnValueOnce(pending.promise);
    await joinScreen();
    await fill();
    await act(async () => {
      button('Join')?.onPress?.();
      button('Join')?.onPress?.();
      await Promise.resolve();
    });
    expect(probe.join).toHaveBeenCalledOnce();
    probe.join.mockResolvedValueOnce({ ok: true });
    await act(async () => pending.resolve({ ok: true }));
    probe.join.mockRejectedValueOnce(new ApiError(0, 'Cannot reach this install.'));
    await press('Join');
    expect(probe.join).toHaveBeenCalledTimes(2);
    expect(field('Name')?.value).toBe('Nina Example');
    await press('Join');
    expect(probe.join).toHaveBeenCalledTimes(3);
    expect(probe.replace).toHaveBeenCalledTimes(2);
  });

  it('aborts an unfinished join and ignores its later success after unmount', async () => {
    const pending = Promise.withResolvers<{ ok: true }>();
    probe.join.mockReturnValue(pending.promise);
    const view = await joinScreen();
    await fill();
    await act(async () => {
      button('Join')?.onPress?.();
      await Promise.resolve();
    });
    const signal = probe.join.mock.calls[0]?.[4] as AbortSignal;
    expect(signal.aborted).toBe(false);
    await act(async () => view.unmount());
    expect(signal.aborted).toBe(true);
    await act(async () => pending.resolve({ ok: true }));
    expect(probe.replace).not.toHaveBeenCalled();
    expect(probe.signIn).not.toHaveBeenCalled();
  });

  it('offers identity, real sign-out and a cancel that sends nothing', async () => {
    probe.phase = 'in';
    probe.me = { name: 'Existing Reader', email: 'reader@example.com' };
    const view = await joinScreen();
    const markup = JSON.stringify(view.toJSON());
    expect(markup).toContain('Existing Reader');
    expect(markup).toContain('reader@example.com');
    await press('Cancel');
    expect(probe.back).toHaveBeenCalledOnce();
    await press('Sign out and join');
    expect(probe.signOut).toHaveBeenCalledOnce();
    expect(probe.join).not.toHaveBeenCalled();
    expect(screenHasNoFixtureSecrets(view)).toBe(true);
  });
});

describe('join sign-in handoff', () => {
  it('synchronously names a typed base parameter and validates it on the sign-in form', async () => {
    expect(signInAfterJoin(BASE)).toEqual({ pathname: '/sign-in', params: { base: BASE } });
    probe.params = { base: BASE };
    const view = await render(<SignIn />);
    expect(field('Install address')?.value).toBe(BASE);
    expect(probe.saved).not.toHaveBeenCalled();
    expect(screenHasNoFixtureSecrets(view)).toBe(true);
  });
});

function screenHasNoFixtureSecrets(view: ReactTestRenderer): boolean {
  const captured = JSON.stringify({
    logs: probe.logs,
    stored: probe.writes.mock.calls,
    screenshot: view.toJSON(),
  });
  return !captured.includes(TOKEN) && !captured.includes(PASSWORD);
}
