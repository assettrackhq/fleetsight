import { beforeEach, describe, expect, it, vi } from 'vitest';
import { confirmEmailToken, refreshMe, requestResetLetter, resetPassword } from './account';
import { call } from './client';

vi.hoisted(() => Object.assign(globalThis, { __DEV__: false }));
vi.mock('./client', async (original) => ({
  ...(await original<typeof import('./client')>()),
  call: vi.fn(),
}));
vi.mock('./session', () => ({ useSession: () => ({ base: 'https://fleet.example.com' }) }));

const BASE = 'https://fleet.example.com';

beforeEach(() => vi.mocked(call).mockReset());

describe('account wire helpers', () => {
  it('asks for the reset letter with no session and only the address', async () => {
    vi.mocked(call).mockResolvedValueOnce({ ok: true } as never);
    await requestResetLetter(BASE, 'who@example.com');
    expect(call).toHaveBeenCalledWith(BASE, 'post', '/v1/auth/forgot', {
      body: { email: 'who@example.com' },
      cookie: null,
    });
  });

  it('resets with the token and carries no session cookie', async () => {
    vi.mocked(call).mockResolvedValueOnce({ ok: true } as never);
    await resetPassword(BASE, 'tok', 'a-long-password');
    expect(call).toHaveBeenCalledWith(BASE, 'post', '/v1/auth/reset', {
      body: { token: 'tok', password: 'a-long-password' },
      cookie: null,
    });
  });

  it('confirms the email link with its token and keeps the session that is signed in', async () => {
    vi.mocked(call).mockResolvedValueOnce({ ok: true } as never);
    await confirmEmailToken(BASE, 'link-token');
    expect(call).toHaveBeenCalledWith(BASE, 'post', '/v1/auth/email/confirm', {
      body: { token: 'link-token' },
    });
  });

  it('rereads the person after a write answered only ok', async () => {
    vi.mocked(call).mockResolvedValueOnce({} as never);
    await refreshMe(BASE);
    expect(call).toHaveBeenCalledWith(BASE, 'get', '/v1/auth/me');
  });
});
