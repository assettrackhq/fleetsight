import type { ReactElement, ReactNode } from 'react';
import {
  act,
  create,
  type ReactTestRenderer,
  type ReactTestRendererJSON,
} from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/api/client';
import { DeleteAccount } from './DeleteAccount';
import { Passkeys } from './Passkeys';
import { TwoFactor } from './TwoFactor';

const probe = vi.hoisted(() => ({
  buttons: [] as Array<{ label: string; disabled?: boolean; onPress: () => void }>,
  fields: [] as Array<{ label: string; value: string; onChangeText: (value: string) => void }>,
  ask: vi.fn(),
  call: vi.fn(),
  amend: vi.fn(),
  lost: vi.fn(),
  remove: vi.fn(),
  open: vi.fn(),
  reload: vi.fn(),
  retry: vi.fn(),
  cleanupPending: false,
  prevent: null as null | {
    enabled: boolean;
    callback: (options: { repeat: () => void }) => void;
  },
  repeat: vi.fn(),
  twoFactor: false,
  passkeys: [] as Array<{ id: string; name: string; createdAt: string; lastUsedAt: string | null }>,
  loadError: null as string | null,
}));
type Children = { children?: ReactNode };

vi.mock('@/api/client', async (original) => {
  const actual = await original<typeof import('@/api/client')>();
  return { ...actual, call: probe.call };
});
vi.mock('@/api/session', () => ({
  useSession: () => ({
    base: 'https://fleet.example',
    me: { twoFactor: probe.twoFactor },
    amend: probe.amend,
    lost: probe.lost,
    deleteAccount: probe.remove,
    retryDeletion: probe.retry,
    cleanupPending: probe.cleanupPending,
  }),
}));
vi.mock('@/api/hooks', () => ({
  useLoad: () => ({
    data: { passkeys: probe.passkeys },
    error: probe.loadError,
    loading: false,
    reload: probe.reload,
  }),
}));
vi.mock('expo-router', () => ({
  usePreventRemove: (enabled: boolean, callback: (options: { repeat: () => void }) => void) => {
    probe.prevent = { enabled, callback };
  },
}));
vi.mock('expo-linking', () => ({ openURL: probe.open }));
vi.mock('react-native', () => ({
  Clipboard: { setString: vi.fn() },
  Platform: { OS: 'ios' },
  StyleSheet: { create: <T,>(styles: T) => styles },
  View: ({ children }: Children) => <div>{children}</div>,
}));
vi.mock('@/ui', () => ({
  ask: probe.ask,
  Button: (props: { label: string; disabled?: boolean; onPress: () => void }) => {
    probe.buttons.push(props);
    return <button type="button">{props.label}</button>;
  },
  Field: (props: { label: string; value: string; onChangeText: (value: string) => void }) => {
    probe.fields.push(props);
    return <input aria-label={props.label} readOnly value={props.value} />;
  },
  Busy: () => null,
  Inset: ({ children }: Children) => <div>{children}</div>,
  Divider: () => null,
  ListRow: ({ title, subtitle }: { title: string; subtitle?: string }) => (
    <div>
      {title}
      <small>{subtitle}</small>
    </div>
  ),
  Refusal: ({ children }: Children) => <aside>{children}</aside>,
  Txt: ({ children }: Children) => <span>{children}</span>,
}));
vi.mock('@/media/handoff', () => ({
  createHandoffFile: vi.fn(() => ({
    delete: vi.fn(),
    writeSync: vi.fn(),
  })),
  handoffFile: vi.fn(async () => {}),
}));

function textOf(value: ReactTestRendererJSON | ReactTestRendererJSON[] | null): string {
  if (value === null) return '';
  if (Array.isArray(value)) return value.map(textOf).join(' ');
  return (value.children ?? [])
    .map((child) => (typeof child === 'string' ? child : textOf(child)))
    .join(' ');
}

function shown(widget: ReactTestRenderer) {
  return textOf(widget.toJSON());
}

async function mount(component: ReactElement): Promise<ReactTestRenderer> {
  let widget!: ReactTestRenderer;
  await act(async () => {
    widget = create(component);
  });
  return widget;
}

function button(label: string) {
  const found = probe.buttons.findLast((held) => held.label === label);
  if (!found) throw new Error(`Missing button ${label}`);
  return found;
}

async function press(label: string) {
  await act(async () => button(label).onPress());
}

async function enter(label: string, value: string) {
  const found = probe.fields.findLast((held) => held.label.startsWith(label));
  if (!found) throw new Error(`Missing field ${label}`);
  await act(async () => found.onChangeText(value));
}

async function sheet(at: number | null) {
  const callback = probe.ask.mock.calls.at(-1)?.[2] as (at: number | null) => void;
  await act(async () => callback(at));
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  probe.buttons.length = 0;
  probe.fields.length = 0;
  probe.twoFactor = false;
  probe.passkeys = [];
  probe.loadError = null;
  probe.prevent = null;
  probe.cleanupPending = false;
  probe.remove.mockResolvedValue(undefined);
  probe.open.mockResolvedValue(undefined);
});

describe('native two-step verification', () => {
  it('keeps setup off until confirmation, then protects one-time codes until kept', async () => {
    probe.call.mockResolvedValueOnce({
      secret: 'FIXTURE-SECRET',
      uri: 'otpauth://totp/fixture?secret=FIXTURE-SECRET',
    });
    const widget = await mount(<TwoFactor />);
    expect(shown(widget)).toContain('Off.');
    await press('Turn on two-step verification');
    await enter('Password', 'fixture-password');
    await press('Start setup');
    expect(probe.call).toHaveBeenCalledWith('https://fleet.example', 'post', '/v1/auth/2fa/start', {
      body: { password: 'fixture-password' },
    });
    expect(shown(widget)).toContain('otpauth://totp/fixture');

    await press('Open authenticator');
    expect(probe.open).toHaveBeenCalledWith('otpauth://totp/fixture?secret=FIXTURE-SECRET');
    await enter('Authenticator code', '123456');
    probe.call.mockResolvedValueOnce({ backupCodes: ['FIXTURE-BACKUP-1', 'FIXTURE-BACKUP-2'] });
    await press('Confirm and turn on');
    expect(probe.call).toHaveBeenLastCalledWith(
      'https://fleet.example',
      'post',
      '/v1/auth/2fa/confirm',
      {
        body: { code: '123456' },
      },
    );
    expect(probe.amend).toHaveBeenCalledWith({ twoFactor: true });
    expect(shown(widget)).toContain('FIXTURE-BACKUP-1');
    expect(probe.prevent?.enabled).toBe(true);

    await press('Copy backup codes');
    const { Clipboard } = await import('react-native');
    expect(Clipboard.setString).toHaveBeenLastCalledWith('FIXTURE-BACKUP-1\nFIXTURE-BACKUP-2');
    await press('Save backup codes');
    const { createHandoffFile, handoffFile } = await import('@/media/handoff');
    expect(createHandoffFile).toHaveBeenCalledWith('.txt');
    expect(handoffFile).toHaveBeenCalled();

    await press('I kept my backup codes');
    await sheet(null);
    expect(shown(widget)).toContain('FIXTURE-BACKUP-1');
    expect(probe.prevent?.enabled).toBe(true);
    await act(async () => probe.prevent?.callback({ repeat: probe.repeat }));
    await sheet(0);
    expect(shown(widget)).not.toContain('FIXTURE-BACKUP-1');
    expect(probe.prevent?.enabled).toBe(false);
    expect(probe.repeat).toHaveBeenCalledTimes(1);
    widget.unmount();
  });

  it('blocks route removal during confirmation and replays Back only after codes are kept', async () => {
    let accepted!: (value: { backupCodes: string[] }) => void;
    const confirmation = new Promise<{ backupCodes: string[] }>((resolve) => {
      accepted = resolve;
    });
    probe.call
      .mockResolvedValueOnce({ secret: 'FIXTURE-SECRET', uri: 'otpauth://fixture' })
      .mockReturnValueOnce(confirmation);
    const widget = await mount(<TwoFactor />);
    await press('Turn on two-step verification');
    await enter('Password', 'fixture-password');
    await press('Start setup');
    await enter('Authenticator code', '123456');
    await press('Confirm and turn on');
    expect(probe.prevent?.enabled).toBe(true);
    await act(async () => probe.prevent?.callback({ repeat: probe.repeat }));
    expect(shown(widget)).toContain('still being completed');
    expect(probe.repeat).not.toHaveBeenCalled();

    await act(async () => {
      accepted({ backupCodes: ['FIXTURE-BACKUP'] });
      await confirmation;
    });
    expect(probe.amend).toHaveBeenCalledWith({ twoFactor: true });
    expect(shown(widget)).toContain('FIXTURE-BACKUP');
    expect(probe.prevent?.enabled).toBe(true);
    await act(async () => probe.prevent?.callback({ repeat: probe.repeat }));
    expect(probe.repeat).not.toHaveBeenCalled();
    await sheet(0);
    expect(probe.repeat).toHaveBeenCalledTimes(1);
    expect(probe.prevent?.enabled).toBe(false);
    widget.unmount();
  });

  it('keeps one-time backup codes visible when a native handoff fails', async () => {
    const file = { delete: vi.fn(), writeSync: vi.fn() };
    const { createHandoffFile, handoffFile } = await import('@/media/handoff');
    vi.mocked(createHandoffFile).mockReturnValueOnce(file as never);
    vi.mocked(handoffFile).mockRejectedValueOnce(new Error('Fixture app could not open'));
    probe.call
      .mockResolvedValueOnce({ secret: 'FIXTURE-SECRET', uri: 'otpauth://fixture' })
      .mockResolvedValueOnce({ backupCodes: ['FIXTURE-BACKUP'] });
    const widget = await mount(<TwoFactor />);
    await press('Turn on two-step verification');
    await enter('Password', 'fixture-password');
    await press('Start setup');
    await enter('Authenticator code', '123456');
    await press('Confirm and turn on');
    await press('Save backup codes');
    expect(shown(widget)).toContain('FIXTURE-BACKUP');
    expect(shown(widget)).toContain('save sheet did not complete');
    expect(file.delete).toHaveBeenCalledTimes(1);
    expect(probe.prevent?.enabled).toBe(true);
    widget.unmount();
  });
  it.each([401, 409, 429])(
    'preserves the session when start is refused with %i',
    async (status) => {
      probe.call.mockRejectedValueOnce(new ApiError(status, 'Fixture refusal'));
      const widget = await mount(<TwoFactor />);
      await press('Turn on two-step verification');
      await enter('Password', 'fixture-password');
      await press('Start setup');
      expect(shown(widget)).toContain(
        status === 409
          ? 'already enabled'
          : status === 429
            ? 'Too many attempts'
            : 'Two-step setup could not start',
      );
      expect(probe.lost).not.toHaveBeenCalled();
      expect(probe.amend).not.toHaveBeenCalled();
      if (status === 409) expect(shown(widget)).toContain('already enabled');
      // The password is cleared after failure; a blank credential cannot be submitted again.
      expect(button('Start setup').disabled).toBe(true);
      widget.unmount();
    },
  );

  it('makes a wrong or late confirmation restart without flipping the account on', async () => {
    probe.call
      .mockResolvedValueOnce({ secret: 'FIXTURE-SECRET', uri: 'otpauth://fixture' })
      .mockRejectedValueOnce(new ApiError(400, 'No longer valid'));
    const widget = await mount(<TwoFactor />);
    await press('Turn on two-step verification');
    await enter('Password', 'fixture-password');
    await press('Start setup');
    await enter('Authenticator code', '999999');
    await press('Confirm and turn on');
    expect(shown(widget)).toContain('wrong or too late. Start again');
    expect(shown(widget)).not.toContain('FIXTURE-SECRET');
    expect(probe.amend).not.toHaveBeenCalled();
    expect(probe.lost).not.toHaveBeenCalled();
    widget.unmount();
  });

  it('accepts a current authenticator code only after the off request succeeds', async () => {
    probe.twoFactor = true;
    probe.call.mockResolvedValueOnce({});
    const widget = await mount(<TwoFactor />);
    await press('Turn off two-step verification');
    await enter('Authenticator code', '654321');
    expect(shown(widget)).toContain('Backup codes work only when signing in.');
    expect(button('Turn off').disabled).toBe(false);
    await press('Turn off');
    expect(probe.call).toHaveBeenCalledWith('https://fleet.example', 'post', '/v1/auth/2fa/off', {
      body: { code: '654321' },
    });
    expect(probe.amend).toHaveBeenCalledWith({ twoFactor: false });
    widget.unmount();
  });

  it('keeps two-step on when off is refused and cancel writes nothing', async () => {
    probe.twoFactor = true;
    probe.call.mockRejectedValueOnce(new ApiError(401, 'Wrong credential'));
    const widget = await mount(<TwoFactor />);
    await press('Turn off two-step verification');
    await enter('Password', 'fixture-password');
    await press('Turn off');
    expect(probe.amend).not.toHaveBeenCalled();
    expect(shown(widget)).toContain('Two-step verification is still on');
    expect(probe.lost).not.toHaveBeenCalled();
    await press('Cancel');
    expect(probe.call).toHaveBeenCalledTimes(1);
    widget.unmount();
  });
});

describe('native passkeys', () => {
  it('shows creation and last-use metadata and cancels removal without a write', async () => {
    probe.passkeys = [
      {
        id: 'key 1',
        name: 'Fixture phone',
        createdAt: '2026-01-01T12:00:00.000Z',
        lastUsedAt: null,
      },
      {
        id: 'key 2',
        name: 'Fixture key',
        createdAt: '2026-01-02T12:00:00.000Z',
        lastUsedAt: '2026-02-02T12:00:00.000Z',
      },
    ];
    const widget = await mount(<Passkeys />);
    expect(shown(widget)).toContain('Created');
    expect(shown(widget)).toContain('Last used never');
    expect(shown(widget)).toContain('other sessions');
    expect(shown(widget)).not.toContain('create passkey');
    await press('Remove Fixture phone');
    await enter('Authenticator code', '123456');
    await press('Remove passkey');
    await sheet(null);
    expect(probe.call).not.toHaveBeenCalled();
    expect(probe.reload).not.toHaveBeenCalled();
    await press('Cancel');
    expect(probe.call).not.toHaveBeenCalled();
    widget.unmount();
  });

  it('uses the current passkey removal route and reloads only after acceptance', async () => {
    probe.passkeys = [
      {
        id: 'key 1',
        name: 'Fixture phone',
        createdAt: '2026-01-01T12:00:00.000Z',
        lastUsedAt: null,
      },
    ];
    probe.call.mockResolvedValueOnce({});
    const widget = await mount(<Passkeys />);
    await press('Remove Fixture phone');
    await enter('Authenticator code', '123456');
    await press('Remove passkey');
    await sheet(0);
    expect(probe.call).toHaveBeenCalledWith(
      'https://fleet.example',
      'post',
      '/v1/auth/passkeys/{id}/remove',
      {
        params: { id: 'key 1' },
        body: { code: '123456' },
      },
    );
    expect(probe.reload).toHaveBeenCalledTimes(1);
    expect(probe.lost).not.toHaveBeenCalled();
    widget.unmount();
  });

  it.each([401, 409, 429])(
    'retains a passkey and session when removal fails with %i',
    async (status) => {
      probe.passkeys = [
        {
          id: 'key 1',
          name: 'Fixture phone',
          createdAt: '2026-01-01T12:00:00.000Z',
          lastUsedAt: null,
        },
      ];
      probe.call.mockRejectedValueOnce(new ApiError(status, 'Fixture refusal'));
      const widget = await mount(<Passkeys />);
      await press('Remove Fixture phone');
      await enter('Password', 'fixture-password');
      await press('Remove passkey');
      await sheet(0);
      expect(shown(widget)).toContain('Fixture phone');
      expect(shown(widget)).toContain(
        status === 429 ? 'Too many attempts' : status === 409 ? 'Refresh its list' : 'not removed',
      );
      if (status === 409) expect(shown(widget)).not.toContain('Check your password');
      expect(probe.reload).not.toHaveBeenCalled();
      expect(probe.lost).not.toHaveBeenCalled();
      widget.unmount();
    },
  );
});

describe('native account deletion', () => {
  it('offers credential-free local recovery only after accepted deletion', async () => {
    probe.cleanupPending = true;
    const widget = await mount(<DeleteAccount />);
    expect(probe.fields).toHaveLength(0);
    expect(shown(widget)).toContain('No password or code is needed');
    await press('Retry local cleanup');
    expect(probe.retry).toHaveBeenCalledTimes(1);
    expect(probe.remove).not.toHaveBeenCalled();
  });

  it('keeps failed local recovery visible, retryable and navigable', async () => {
    probe.cleanupPending = true;
    probe.retry.mockRejectedValueOnce(new Error('Fixture locked store'));
    const widget = await mount(<DeleteAccount />);
    await press('Retry local cleanup');
    expect(shown(widget)).toContain('Local cleanup is still unfinished');
    expect(probe.prevent?.enabled).toBe(false);
    probe.retry.mockResolvedValueOnce(undefined);
    await press('Retry local cleanup');
    expect(probe.retry).toHaveBeenCalledTimes(2);
    widget.unmount();
  });

  it('requires password and a six-digit code for a protected account and cancels cleanly', async () => {
    probe.twoFactor = true;
    const widget = await mount(<DeleteAccount />);
    await press('Delete account');
    await enter('Password', 'fixture-password');
    await enter('Authenticator code', '123');
    expect(button('Delete my account').disabled).toBe(true);
    await enter('Authenticator code', '123456');
    expect(button('Delete my account').disabled).toBe(false);
    await press('Cancel');
    expect(probe.remove).not.toHaveBeenCalled();
    widget.unmount();
  });

  it.each([401, 409])('keeps account and session after deletion refusal %i', async (status) => {
    probe.twoFactor = true;
    probe.remove.mockRejectedValueOnce(new ApiError(status, 'Deletion refused'));
    const widget = await mount(<DeleteAccount />);
    await press('Delete account');
    await enter('Password', 'fixture-password');
    await enter('Authenticator code', '123456');
    await press('Delete my account');
    await sheet(0);
    expect(probe.remove).toHaveBeenCalledWith({ password: 'fixture-password', code: '123456' });
    expect(shown(widget)).toContain(status === 409 ? 'last owner' : 'The account was not deleted');
    expect(probe.lost).not.toHaveBeenCalled();
    widget.unmount();
  });
});
