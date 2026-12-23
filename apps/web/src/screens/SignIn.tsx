// The front door, and the first screen anyone sees once the install script finishes.
// Email, password, and a code after them if the account asks for one, or a passkey in their place,
// plus an edition's own registration when it adds one. A forgotten password is asked for here and
// mended by the link in the letter, at /reset/<token>.
import type { PasskeyRequest, PasskeySignIn, SignInAnswer } from '@routly/contract';
import { type FormEvent, useEffect, useState } from 'react';
import { ApiError, api } from '@/api';
import { useBrand } from '@/app/brand';
import { SIGN_IN_EXTRA } from '@/app/extensions';
import { Fingerprint } from '@/components/icons';
import { DoorBrand, DoorFoot } from '@/components/layout/Door';
import { Button } from '@/components/ui/button';
import { Input, Label } from '@/components/ui/field';
import { Problem } from '@/components/ui/notice';
import { askPasskey, PasskeyError, passkeysWork } from '@/lib/passkeys';
import { m } from '@/paraglide/messages.js';
import { ForgotPassword } from './ForgotPassword';

/** The server's lower-case line is for logs; the person gets a sentence per status. */
function refusal(failed: unknown, wrong: string): string {
  // A 502 from the proxy or a dead fetch is not something to show as "Bad Gateway".
  if (!(failed instanceof ApiError) || failed.status >= 500) return m.common_error_unreachable();
  if (failed.status === 401) return wrong;
  if (failed.status === 429) return m.common_error_too_many();
  return m.signin_error_failed();
}

export function SignIn({ onSignedIn }: { onSignedIn: () => void }) {
  const brand = useBrand();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  // The server answers the password with this instead of a session when two-step is on.
  const [second, setSecond] = useState(false);
  // The passkey's answer, while it waits for a code.
  const [held, setHeld] = useState<PasskeySignIn['answer'] | null>(null);
  const [shown, setShown] = useState(false);
  const [capsLock, setCapsLock] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [forgot, setForgot] = useState(false);
  const [extra, setExtra] = useState<typeof SIGN_IN_EXTRA>(null);
  const [joining, setJoining] = useState(false);

  useEffect(() => {
    let live = true;
    if (SIGN_IN_EXTRA)
      void SIGN_IN_EXTRA.available().then(
        (open) => {
          if (live && open) setExtra(SIGN_IN_EXTRA);
        },
        () => undefined,
      );
    return () => {
      live = false;
    };
  }, []);

  /// `ask` answers null when the person called it off, which is nothing to report.
  async function enter(ask: () => Promise<SignInAnswer | null>, wrong: string) {
    setBusy(true);
    setError(null);
    try {
      const answer = await ask();
      if (!answer) return;
      // The person carries `twoFactor` too, so only the id says a session was opened.
      if (!('id' in answer)) {
        setSecond(true);
        return;
      }
      onSignedIn();
    } catch (failed) {
      setError(failed instanceof PasskeyError ? failed.message : refusal(failed, wrong));
    } finally {
      setBusy(false);
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    if (held)
      return enter(
        () => api.post<SignInAnswer>('/auth/sign-in/passkey', { answer: held, code }),
        m.signin_error_passkey_code(),
      );
    return enter(
      () => api.post<SignInAnswer>('/auth/sign-in', { email, password, code: code || undefined }),
      second ? m.signin_error_wrong_code() : m.signin_error_wrong_credentials(),
    );
  }

  const withPasskey = () =>
    enter(async () => {
      const answer = await askPasskey(
        await api.post<PasskeyRequest>('/auth/sign-in/passkey/start'),
      );
      if (!answer) return null;
      const said = await api.post<SignInAnswer>('/auth/sign-in/passkey', { answer });
      // Sent again beside the code: the server keeps nothing between the two steps.
      if (!('id' in said)) setHeld(answer);
      return said;
    }, m.signin_error_passkey());

  function startOver() {
    setHeld(null);
    setSecond(false);
    setCode('');
    setError(null);
  }

  return (
    <div className="grid min-h-full place-items-center bg-muted/40 px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex items-center gap-2">
          <DoorBrand brand={brand} />
        </div>

        {forgot ? (
          <ForgotPassword email={email} setEmail={setEmail} onBack={() => setForgot(false)} />
        ) : extra && joining ? (
          <extra.screen onBack={() => setJoining(false)} />
        ) : (
          <form
            onSubmit={submit}
            autoComplete="on"
            className="rounded-2xl border border-border bg-card p-5 shadow-pop"
          >
            <h1 className="text-title font-semibold">
              {brand?.headline || m.signin_title_sign_in()}
            </h1>
            {brand?.welcome ? (
              <p className="mt-1 text-body text-muted-foreground">{brand.welcome}</p>
            ) : null}

            {held ? null : (
              <div className="mt-4 space-y-3">
                <div>
                  <Label htmlFor="email" className="block">
                    {m.common_term_email()}
                  </Label>
                  <Input
                    id="email"
                    type="email"
                    autoComplete="username"
                    autoFocus
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="mt-1"
                  />
                </div>

                <div>
                  <Label htmlFor="password" className="block">
                    {m.common_term_password()}
                  </Label>
                  <div className="relative mt-1">
                    <Input
                      id="password"
                      type={shown ? 'text' : 'password'}
                      autoComplete="current-password"
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      onKeyUp={(e) => setCapsLock(e.getModifierState('CapsLock'))}
                      className="pr-9"
                    />
                    <button
                      type="button"
                      onClick={() => setShown(!shown)}
                      aria-pressed={shown}
                      aria-label={
                        shown ? m.signin_tip_hide_password() : m.signin_tip_show_password()
                      }
                      title={shown ? m.signin_tip_hide_password() : m.signin_tip_show_password()}
                      className="absolute inset-y-0 right-0 grid w-9 place-items-center text-muted-foreground transition-colors hover:text-foreground"
                    >
                      <Eye off={shown} />
                    </button>
                  </div>
                </div>
              </div>
            )}

            {second ? (
              <div className="mt-3">
                <Label htmlFor="code" className="block">
                  {m.signin_field_code()}
                </Label>
                <Input
                  id="code"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={9}
                  autoFocus
                  required
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  placeholder="000000"
                  className="mt-1"
                />
              </div>
            ) : null}

            {capsLock ? (
              <p className="mt-2 text-label text-muted-foreground">{m.signin_text_caps_lock()}</p>
            ) : null}
            <div className="mt-3">
              <Problem error={error} />
            </div>

            <Button
              type="submit"
              variant="primary"
              disabled={busy}
              className="mt-4 w-full justify-center"
            >
              {busy
                ? m.signin_button_signing_in()
                : second
                  ? m.signin_button_check_code()
                  : m.signin_button_sign_in()}
            </Button>
            {held ? (
              <button
                type="button"
                onClick={startOver}
                className="mt-3 w-full text-center text-label text-muted-foreground transition-colors hover:text-foreground"
              >
                {m.signin_button_back_to_sign_in()}
              </button>
            ) : null}
            {second ? null : (
              <>
                {passkeysWork(brand?.passkeyOrigin) ? (
                  <Button
                    disabled={busy}
                    onClick={() => void withPasskey()}
                    className="mt-2 w-full justify-center"
                  >
                    <Fingerprint className="size-4" />
                    {m.signin_button_passkey()}
                  </Button>
                ) : null}
                <button
                  type="button"
                  onClick={() => setForgot(true)}
                  className="mt-3 w-full text-center text-label text-muted-foreground transition-colors hover:text-foreground"
                >
                  {m.signin_button_forgot()}
                </button>
                {extra ? (
                  <button
                    type="button"
                    onClick={() => setJoining(true)}
                    className="mt-3 w-full text-center text-label text-muted-foreground transition-colors hover:text-foreground"
                  >
                    {extra.label}
                  </button>
                ) : null}
              </>
            )}
          </form>
        )}
        <DoorFoot brand={brand} />
      </div>
    </div>
  );
}

/** The usual eye, struck through once the password is on screen. */
function Eye({ off }: { off: boolean }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className="size-4"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12Z" />
      <circle cx="12" cy="12" r="2.75" />
      {off ? <path d="m4 20 16-16" /> : null}
    </svg>
  );
}
