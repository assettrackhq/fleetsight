import { useState } from 'react';
import { ApiError, api } from '@/api';
import { m } from '@/paraglide/messages.js';

/**
 * Opens a shared link with its password. The server answers a dead link the same way before and
 * after the password (404 or 410) and checks the link before the password, so the first answer
 * is enough to stop showing the form.
 */
export function useOpenShare<T>(path: string, noun: 'clip' | 'screen') {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dead, setDead] = useState(false);

  async function open(password: string): Promise<T | undefined> {
    setBusy(true);
    setError(null);
    try {
      return await api.post<T>(path, { password });
    } catch (failed) {
      const status = failed instanceof ApiError ? failed.status : 0;
      if (status === 404) {
        setDead(true);
        setError(m.share_error_not_found());
      } else if (status === 410) {
        setDead(true);
        setError(noun === 'clip' ? m.share_error_clip_gone() : m.share_error_screen_gone());
      } else if (status === 401) setError(m.share_error_wrong_password());
      else if (status === 429) setError(m.common_error_too_many());
      else if (status > 0 && status < 500) setError(m.share_error_failed());
      else setError(m.common_error_unreachable());
      return undefined;
    } finally {
      setBusy(false);
    }
  }

  return { open, busy, error, dead };
}
