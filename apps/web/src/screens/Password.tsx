// The far end of a mailed link: an invitation, where the newcomer names themself too, or a reset.
// Either way the token is the whole of the proof, so this sits outside the session.
import { PASSWORD_MIN } from '@fleetsight-core/contract';
import { type FormEvent, useState } from 'react';
import { useParams } from 'react-router-dom';
import { ApiError, api } from '@/api';
import { Mark } from '@/components/icons';
import { useGo } from '@/components/nav';
import { Button } from '@/components/ui/button';
import { Input, Label } from '@/components/ui/field';
import { Problem } from '@/components/ui/notice';
import { m } from '@/paraglide/messages.js';

export function ChoosePassword({ kind }: { kind: 'join' | 'reset' }) {
  const { token = '' } = useParams();
  const go = useGo();
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (kind === 'join') await api.post('/users/join', { token, name, password });
      else await api.post('/auth/reset', { token, password });
      setDone(true);
    } catch (failed) {
      // The length is held by the field, so a 400 here is the link itself.
      setError(
        failed instanceof ApiError && failed.status === 400
          ? m.signin_error_link_spent()
          : failed instanceof ApiError && failed.status === 429
            ? m.common_error_too_many()
            : m.common_error_unreachable(),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid min-h-dvh place-items-center bg-muted/40 px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex items-center gap-2">
          <span className="grid size-9 place-items-center rounded-xl bg-primary text-primary-foreground">
            <Mark className="size-4.5" />
          </span>
          <span className="text-title font-semibold">{m.signin_text_product_name()}</span>
        </div>

        {done ? (
          <div className="rounded-2xl border border-border bg-card p-5 shadow-pop">
            <h1 className="text-title font-semibold">
              {kind === 'join' ? m.signin_title_joined() : m.signin_title_password_set()}
            </h1>
            <p className="mt-2 text-body text-muted-foreground">{m.signin_text_sign_in_now()}</p>
            <Button
              variant="primary"
              onClick={() => void go('/', { replace: true })}
              className="mt-4 w-full justify-center"
            >
              {m.signin_button_sign_in()}
            </Button>
          </div>
        ) : (
          <form
            onSubmit={submit}
            autoComplete="on"
            className="rounded-2xl border border-border bg-card p-5 shadow-pop"
          >
            <h1 className="text-title font-semibold">
              {kind === 'join' ? m.signin_title_join() : m.signin_title_reset()}
            </h1>

            <div className="mt-4 space-y-3">
              {kind === 'join' ? (
                <div>
                  <Label htmlFor="name" className="block">
                    {m.common_term_name()}
                  </Label>
                  <Input
                    id="name"
                    autoComplete="name"
                    autoFocus
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="mt-1"
                  />
                </div>
              ) : null}
              <div>
                <Label htmlFor="password" className="block">
                  {m.signin_field_new_password()}
                </Label>
                <Input
                  id="password"
                  type="password"
                  autoComplete="new-password"
                  autoFocus={kind === 'reset'}
                  required
                  minLength={PASSWORD_MIN}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="mt-1"
                />
                <p className="mt-1 text-label text-muted-foreground">
                  {m.signin_text_password_length({ count: PASSWORD_MIN })}
                </p>
              </div>
            </div>

            <div className="mt-3">
              <Problem error={error} />
            </div>

            <Button
              type="submit"
              variant="primary"
              disabled={busy}
              className="mt-4 w-full justify-center"
            >
              {kind === 'join' ? m.signin_button_join() : m.signin_button_set_password()}
            </Button>
          </form>
        )}
      </div>
    </div>
  );
}
