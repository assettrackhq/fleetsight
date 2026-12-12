// Where `fleetsight login` sends a person, outside the console like the sign-in page: the code
// their terminal printed, what asked for it, and the key it will be handed. The terminal collects
// the key itself, so its secret never shows here.
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { can, keyCeiling } from '@/access';
import { ApiError, api, type DeviceRequest, type Me, useLoad, useSend } from '@/api';
import { useBrand } from '@/app/brand';
import { CircleX, Clock, Hourglass, Monitor, Network, ShieldCheck } from '@/components/icons';
import { DoorBrand, DoorFoot } from '@/components/layout/Door';
import { Button } from '@/components/ui/button';
import { FailedState, Skeleton } from '@/components/ui/feedback';
import { Input, Label } from '@/components/ui/field';
import { Problem } from '@/components/ui/notice';
import { RowGroup, ValueRow } from '@/components/ui/setting-rows';
import { at } from '@/format';
import { m } from '@/paraglide/messages.js';
import { SignIn } from './SignIn';
import { type KeyDraft, KeyFields } from './settings/Keys/panel';

/** `abcd efgh`, `ABCDEFGH` and `abcd-efgh` all become `ABCD-EFGH` as they are typed. */
function codeOf(typed: string): string {
  const letters = typed
    .toUpperCase()
    .replace(/[^A-Z]/g, '')
    .slice(0, 8);
  return letters.length > 4 ? `${letters.slice(0, 4)}-${letters.slice(4)}` : letters;
}

export function DevicePage() {
  const [me, setMe] = useState<Me | null>(null);
  const [asked, setAsked] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const refresh = useCallback(() => {
    api.get<Me>('/auth/me').then(
      (user) => {
        setMe(user);
        setProblem(null);
        setAsked(true);
      },
      (failed: Error) => {
        // Only a 401 says nobody is signed in; anything else says nothing about the session.
        if (failed instanceof ApiError && failed.status === 401) {
          setMe(null);
          setProblem(null);
        } else setProblem(failed.message);
        setAsked(true);
      },
    );
  }, []);
  useEffect(() => refresh(), [refresh]);

  if (!asked) return null;
  if (!me && problem !== null)
    return <FailedState title={m.common_error_unreachable()} error={problem} onRetry={refresh} />;
  // Signing in here keeps the address, and with it the code the terminal put in the link.
  if (!me) return <SignIn onSignedIn={refresh} />;
  return <Door me={me} onSignOut={() => void api.post('/auth/sign-out').then(refresh, refresh)} />;
}

function Door({ me, onSignOut }: { me: Me; onSignOut: () => void }) {
  const brand = useBrand();
  const [params, setParams] = useSearchParams();
  const code = codeOf(params.get('code') ?? '');
  return (
    <div className="grid min-h-full place-items-center bg-muted/40 px-4 py-10">
      <div className="w-full max-w-md">
        <div className="mb-6 flex items-center gap-2">
          <DoorBrand brand={brand} />
        </div>
        <div className="rounded-2xl border border-border bg-card p-5 shadow-pop">
          {!can(me, 'keys.write') ? (
            <>
              <h1 className="text-title font-semibold">{m.settings_title_device()}</h1>
              <div className="mt-3">
                <Problem error={m.settings_error_device_not_allowed()} />
              </div>
            </>
          ) : code.length === 9 ? (
            <Request code={code} />
          ) : (
            <AskCode initial={code} onCode={(typed) => setParams({ code: typed })} />
          )}
        </div>
        <p className="mt-3 text-center text-label text-muted-foreground">
          {m.settings_text_device_signed_in({ email: me.email })}{' '}
          <button
            type="button"
            onClick={onSignOut}
            className="underline-offset-2 transition-colors hover:text-foreground hover:underline"
          >
            {m.settings_button_device_not_you()}
          </button>
        </p>
        <DoorFoot brand={brand} />
      </div>
    </div>
  );
}

function AskCode({ initial, onCode }: { initial: string; onCode: (code: string) => void }) {
  const [typed, setTyped] = useState(initial);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (typed.length === 9) onCode(typed);
  };
  return (
    <form onSubmit={submit}>
      <h1 className="text-title font-semibold">{m.settings_title_device()}</h1>
      <p className="mt-1 text-body text-muted-foreground">{m.settings_text_device_where()}</p>
      <Label htmlFor="device-code" className="sr-only">
        {m.settings_field_device_code()}
      </Label>
      <Input
        id="device-code"
        autoFocus
        autoComplete="off"
        autoCapitalize="characters"
        spellCheck={false}
        className="mt-4 h-14! text-center font-mono text-figure-lg! tracking-[0.3em]"
        placeholder="XXXX-XXXX"
        value={typed}
        onChange={(e) => setTyped(codeOf(e.target.value))}
      />
      <Button
        type="submit"
        variant="primary"
        className="mt-4 w-full justify-center"
        disabled={typed.length !== 9}
      >
        {m.settings_button_device_find()}
      </Button>
    </form>
  );
}

function Request({ code }: { code: string }) {
  const { data, error } = useLoad<DeviceRequest>(`/device/${encodeURIComponent(code)}`);
  const { send, busy, error: failed } = useSend();
  const [draft, setDraft] = useState<KeyDraft>({
    name: '',
    role: 'viewer',
    actions: keyCeiling('viewer'),
    days: '30',
  });
  const [done, setDone] = useState<'approved' | 'denied' | null>(null);

  if (error)
    return (
      <>
        <h1 className="text-title font-semibold">{m.settings_title_device()}</h1>
        <div className="mt-3">
          <Problem error={error} />
        </div>
      </>
    );
  if (!data) return <Skeleton className="h-96 w-full" />;
  const name = draft.name || data.client;

  async function approve() {
    const { role, actions, days } = draft;
    const ok = await send(() =>
      api.post(`/device/${encodeURIComponent(code)}/approve`, {
        name,
        role,
        actions,
        expiresInDays: Number(days),
      }),
    );
    if (ok) setDone('approved');
  }

  async function deny() {
    const ok = await send(() => api.post(`/device/${encodeURIComponent(code)}/deny`));
    if (ok) setDone('denied');
  }

  const decided = done ?? (data.state === 'pending' ? null : data.state);
  if (decided) return <Decided approved={decided !== 'denied'} />;

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-title font-semibold">{m.settings_title_device_confirm()}</h1>
        <p className="mt-1 text-body text-muted-foreground">{m.settings_text_device_match()}</p>
      </div>
      <p className="rounded-xl border border-border bg-muted/40 py-3 text-center font-mono text-figure-lg tracking-[0.3em]">
        {data.userCode}
      </p>
      <RowGroup title={m.settings_panel_device_request()}>
        <ValueRow icon={Monitor} label={m.settings_term_device_client()} value={data.client} />
        <ValueRow icon={Network} label={m.settings_term_device_ip()} value={data.ip} />
        <ValueRow icon={Clock} label={m.settings_term_device_asked()} value={at(data.createdAt)} />
        <ValueRow icon={Hourglass} label={m.common_term_expires()} value={at(data.expiresAt)} />
      </RowGroup>
      <KeyFields draft={{ ...draft, name }} onDraft={setDraft} />
      <p className="rounded-lg border border-warning/40 bg-warning/15 px-3 py-2 text-body">
        {m.settings_tip_device_only_yours()}
      </p>
      <Problem error={failed} />
      <div className="flex flex-col gap-2">
        <Button
          variant="primary"
          className="w-full justify-center"
          disabled={busy || !name || draft.actions.length === 0}
          onClick={approve}
        >
          {m.settings_button_device_approve()}
        </Button>
        <Button variant="ghost" className="w-full justify-center" disabled={busy} onClick={deny}>
          {m.settings_button_device_deny()}
        </Button>
      </div>
    </div>
  );
}

function Decided({ approved }: { approved: boolean }) {
  const Icon = approved ? ShieldCheck : CircleX;
  return (
    <div className="flex flex-col items-center py-4 text-center">
      <Icon className={approved ? 'size-10 text-success' : 'size-10 text-muted-foreground'} />
      <h1 className="mt-3 text-title font-semibold">
        {approved ? m.settings_title_device_approved() : m.settings_title_device_denied()}
      </h1>
      <p className="mt-1 text-body text-muted-foreground">
        {approved ? m.settings_text_device_approved() : m.settings_text_device_denied()}
      </p>
    </div>
  );
}
