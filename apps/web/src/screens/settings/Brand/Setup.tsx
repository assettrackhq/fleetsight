// The brand setup, offered once to someone who may change settings: four short questions with a
// sketch of the console beside them, written in one go at the end. Afterwards the brand is edited
// in Settings › Brand like any other setting.

import type { Brand } from '@fleetsight/contract';
import { useEffect, useState } from 'react';
import { api, type Me, type Settings, useLoad, useSend } from '@/api';
import { useThemeMode } from '@/app/appearance';
import { brandChanged } from '@/app/brand';
import { ArrowLeft, ArrowRight, Check } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Problem } from '@/components/ui/notice';
import { initials } from '@/format';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';
import { brandPaint, Stage } from './Preview';
import { type Draft, STEPS } from './Steps';

function Progress({ at }: { at: number }) {
  return (
    <ol className="grid gap-1" style={{ gridTemplateColumns: `repeat(${STEPS.length}, 1fr)` }}>
      {STEPS.map((step, i) => (
        <li
          key={step.title()}
          aria-current={i === at ? 'step' : undefined}
          className={cn(
            'h-[3px] rounded-full transition-colors duration-500',
            i < at ? 'bg-accent' : 'bg-border',
          )}
        />
      ))}
    </ol>
  );
}

function Ready({ name, done }: { name: string; done: string[] }) {
  return (
    <>
      <div className="grid gap-1.5">
        <h1 className="text-heading font-semibold tracking-tight">
          {m.settings_title_setup_ready({ name })}
        </h1>
        <p className="text-body text-muted-foreground">{m.settings_text_setup_ready()}</p>
      </div>
      <ul className="grid gap-3">
        {done.map((line, i) => (
          <li
            key={line}
            className="enters flex items-center gap-2.5 text-body"
            style={{ transitionDelay: `${150 * (i + 1)}ms` }}
          >
            <span className="grid size-4 place-items-center rounded bg-accent text-accent-foreground">
              <Check className="size-3" />
            </span>
            {line}
          </li>
        ))}
      </ul>
    </>
  );
}

export function BrandSetup({ me, onDone }: { me: Me; onDone: () => void }) {
  const { data, reload } = useLoad<Settings>('/settings');
  const { send, error } = useSend();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [at, setAt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const mode = useThemeMode();

  useEffect(() => {
    if (!data || draft) return;
    const monogram = data.brand.monogram || initials(data.installName);
    setDraft({ installName: data.installName, brand: { ...data.brand, monogram } });
  }, [data, draft]);

  if (!draft) return <div className="min-h-dvh bg-background" />;

  const set = <K extends keyof Brand>(key: K, value: Brand[K]) =>
    setDraft((prev) => prev && { ...prev, brand: { ...prev.brand, [key]: value } });
  // The monogram follows the name until someone types their own in Settings › Brand.
  const setName = (installName: string) =>
    setDraft((prev) => {
      if (!prev) return prev;
      const auto = !prev.brand.monogram || prev.brand.monogram === initials(prev.installName);
      const monogram = auto
        ? installName.trim()
          ? initials(installName)
          : ''
        : prev.brand.monogram;
      return { installName, brand: { ...prev.brand, monogram } };
    });

  const finish = async () => {
    setBusy(true);
    const answer = await send(() =>
      api.put('/settings', {
        installName: draft.installName.trim() || m.shell_text_default_install_name(),
        brand: draft.brand,
        brandSetUp: true,
      }),
    );
    setBusy(false);
    if (answer === undefined) return;
    setSaved(true);
  };
  const open = () => {
    brandChanged();
    reload();
    onDone();
  };

  const name = draft.installName.trim() || m.shell_text_default_install_name();
  const step = STEPS[at] ?? STEPS[0];
  const last = at === STEPS.length - 1;
  const { brand } = draft;
  const done = [
    m.settings_text_setup_done_name({ name }),
    brand.mark || brand.color ? m.settings_text_setup_done_logo() : null,
    brand.headline || brand.welcome ? m.settings_text_setup_done_sign_in() : null,
    brand.supportEmail || brand.supportUrl ? m.settings_text_setup_done_support() : null,
  ].filter((line) => line !== null);

  return (
    <div
      className="grid min-h-dvh bg-background lg:grid-cols-[minmax(0,32rem)_minmax(0,1fr)]"
      style={brandPaint(brand, mode)}
    >
      <section className="flex flex-col px-8 py-8">
        <div className="mx-auto flex w-full max-w-80 flex-1 flex-col">
          <header className="grid gap-3">
            <div className="flex items-baseline justify-between gap-4 text-caption">
              <span className="font-medium">{m.settings_text_setup_welcome({ name })}</span>
              <span className="text-muted-foreground">
                {saved
                  ? m.settings_text_setup_finishing()
                  : m.settings_text_setup_step({ step: at + 1, steps: STEPS.length })}
              </span>
            </div>
            <Progress at={saved ? STEPS.length : at} />
          </header>
          <form
            key={saved ? 'ready' : at}
            className="enters my-auto grid gap-6 py-10"
            onSubmit={(e) => {
              e.preventDefault();
              if (saved) open();
              else if (last) void finish();
              else setAt(at + 1);
            }}
          >
            {saved ? (
              <Ready name={name} done={done} />
            ) : (
              <>
                <div className="grid gap-1.5">
                  <h1 className="text-heading font-semibold tracking-tight">{step.title()}</h1>
                  <p className="text-body text-muted-foreground">{step.text()}</p>
                </div>
                <div className="grid gap-4">
                  <step.Body draft={draft} set={set} setName={setName} />
                </div>
              </>
            )}
            <Problem error={error} />
            <footer className="flex items-center justify-between gap-3 pt-6">
              {at > 0 && !saved ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={busy}
                  onClick={() => setAt(at - 1)}
                >
                  <ArrowLeft className="size-3.5" />
                  {m.common_button_back()}
                </Button>
              ) : (
                <span />
              )}
              <Button type="submit" variant="accent" size="sm" disabled={busy}>
                {saved
                  ? m.settings_button_setup_open({ name })
                  : last
                    ? m.settings_button_setup_finish()
                    : m.settings_button_setup_continue()}
                <ArrowRight className="size-3.5" />
              </Button>
            </footer>
          </form>
        </div>
      </section>
      {/* A picture of the console: its links and landmarks are not for tabbing or reading out. */}
      <aside className="hidden lg:block" aria-hidden="true" inert>
        <Stage
          brand={brand}
          name={name}
          who={{ name: me.name, email: me.email }}
          focus={saved ? 'none' : step.focus}
          whole={saved}
        />
      </aside>
    </div>
  );
}
