// The far end of the link mailed to a new sign-in address. The address changes on the click and not
// on load: a mail scanner opens every link it delivers.
import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { ApiError, api } from '@/api';
import { useBrand } from '@/app/brand';
import { DoorBrand, DoorFoot } from '@/components/layout/Door';
import { useGo } from '@/components/nav';
import { Button } from '@/components/ui/button';
import { Problem } from '@/components/ui/notice';
import { m } from '@/paraglide/messages.js';

export function confirmProblem(failed: unknown): string {
  const status = failed instanceof ApiError ? failed.status : 0;
  if (status === 400) return m.signin_error_link_spent();
  if (status === 409) return m.signin_error_email_taken();
  return m.common_error_unreachable();
}

export function ConfirmEmail() {
  const { token = '' } = useParams();
  const go = useGo();
  const brand = useBrand();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      await api.post('/auth/email/confirm', { token });
      setDone(true);
    } catch (failed) {
      setError(confirmProblem(failed));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid min-h-dvh place-items-center bg-muted/40 px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex items-center gap-2">
          <DoorBrand brand={brand} />
        </div>
        <div className="rounded-2xl border border-border bg-card p-5 shadow-pop">
          <h1 className="text-title font-semibold">
            {done ? m.signin_title_email_changed() : m.signin_title_confirm_email()}
          </h1>
          <p className="mt-2 mb-4 text-body text-muted-foreground">
            {done ? m.signin_text_email_changed() : m.signin_text_confirm_email()}
          </p>
          <Problem error={error} />
          <Button
            variant="primary"
            disabled={busy}
            className="mt-4 w-full justify-center"
            onClick={() => void (done ? go('/', { replace: true }) : confirm())}
          >
            {done ? m.signin_button_open_console() : m.signin_button_confirm_email()}
          </Button>
        </div>
        <DoorFoot brand={brand} />
      </div>
    </div>
  );
}
