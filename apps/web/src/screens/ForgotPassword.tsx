import { type FormEvent, useState } from 'react';
import { ApiError, api } from '@/api';
import { Button } from '@/components/ui/button';
import { Input, Label } from '@/components/ui/field';
import { Problem } from '@/components/ui/notice';
import { m } from '@/paraglide/messages.js';

/**
 * Asks for a letter. The answer is the same whether the address signs in here or not, so the
 * form cannot be used to learn who has an account; only an install without mail says otherwise.
 */
export function ForgotPassword({
  email,
  setEmail,
  onBack,
}: {
  email: string;
  setEmail: (email: string) => void;
  onBack: () => void;
}) {
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.post('/auth/forgot', { email });
      setSent(true);
    } catch (failed) {
      setError(
        failed instanceof ApiError && failed.status === 503
          ? m.signin_error_no_mail()
          : failed instanceof ApiError && failed.status === 429
            ? m.common_error_too_many()
            : m.common_error_unreachable(),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="rounded-2xl border border-border bg-card p-5 shadow-pop">
      <h1 className="text-title font-semibold">{m.signin_title_forgot()}</h1>
      {sent ? (
        <p className="mt-2 text-body text-muted-foreground">
          {m.signin_text_letter_sent({ email })}
        </p>
      ) : (
        <>
          <p className="mt-2 text-body text-muted-foreground">{m.signin_text_forgot()}</p>
          <div className="mt-4">
            <Label htmlFor="forgot-email" className="block">
              {m.common_term_email()}
            </Label>
            <Input
              id="forgot-email"
              type="email"
              autoComplete="username"
              autoFocus
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="mt-1"
            />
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
            {m.signin_button_send_link()}
          </Button>
        </>
      )}
      <button
        type="button"
        onClick={onBack}
        className="mt-3 w-full text-center text-label text-muted-foreground transition-colors hover:text-foreground"
      >
        {m.signin_button_back_to_sign_in()}
      </button>
    </form>
  );
}
