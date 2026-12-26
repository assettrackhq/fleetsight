import { ApiError, call } from '@/api/client';

export const PASSWORD_MINIMUM = 12;
export const INVITATION_REFUSAL = 'This invitation no longer works. Ask for a new one.';

/** The opaque token only occupies this request's arguments and JSON body. */
export function joinInstall(
  base: string,
  token: string,
  name: string,
  password: string,
  signal: AbortSignal,
) {
  return call(base, 'post', '/v1/users/join', {
    cookie: null,
    signal,
    body: { token, name, password },
  });
}

/** A bad token gets one stable response rather than the server's diagnostic wording. */
export function joinFailure(reason: unknown): string | null {
  if (reason instanceof ApiError && reason.cancelled) return null;
  if (reason instanceof ApiError && reason.status === 400) return INVITATION_REFUSAL;
  return reason instanceof Error ? reason.message : String(reason);
}
