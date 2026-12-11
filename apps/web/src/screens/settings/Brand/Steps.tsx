// What each step of the brand setup asks, kept to the few fields a first visit needs, and which
// part of the sketch beside it the step changes. The rest of the brand waits in Settings › Brand.

import { type Brand, inkOn } from '@fleetsight-core/contract';
import { type ReactNode, useId } from 'react';
import { BrandTile } from '@/components/layout/Brand';
import { buttonStyles } from '@/components/ui/button';
import { Input, Row, Textarea } from '@/components/ui/field';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';
import type { Focus } from './Preview';
import { IMAGE_TYPES, readImage } from './rows';

export type Draft = { installName: string; brand: Brand };
type Edit = {
  draft: Draft;
  set: <K extends keyof Brand>(key: K, value: Brand[K]) => void;
  setName: (name: string) => void;
};

/// Muted colours that read with white letters, so the first pick needs no warning.
const SWATCHES = ['#18181b', '#52525b', '#7c6f64', '#4d7c0f', '#b45309', '#1d4ed8', '#0f766e'];

function NameStep({ draft, setName }: Edit) {
  return (
    <Row label={m.settings_field_brand_name()}>
      <Input
        value={draft.installName}
        autoFocus
        placeholder={m.settings_text_setup_name_placeholder()}
        onChange={(e) => setName(e.target.value)}
      />
    </Row>
  );
}

function LogoStep({ draft, set }: Edit) {
  const { brand } = draft;
  const id = useId();
  const color = brand.color;
  return (
    <>
      <div className="flex items-center gap-3">
        <BrandTile
          look={{
            name: draft.installName,
            logo: null,
            mark: brand.mark,
            monogram: brand.monogram,
            color,
          }}
          className="size-12 rounded-xl text-heading"
        />
        <div className="grid gap-1">
          <label htmlFor={id} className={cn(buttonStyles('outline', 'sm'), 'w-fit cursor-pointer')}>
            {m.settings_button_setup_upload()}
          </label>
          <input
            id={id}
            type="file"
            accept={IMAGE_TYPES}
            className="sr-only"
            onChange={async (e) => {
              const file = e.currentTarget.files?.[0];
              e.currentTarget.value = '';
              if (file) set('mark', await readImage(file));
            }}
          />
          <span className="text-caption text-muted-foreground">
            {m.settings_text_setup_upload_hint()}
          </span>
        </div>
      </div>
      <div className="grid gap-2">
        <span className="text-label text-muted-foreground">{m.settings_text_setup_monogram()}</span>
        <div className="flex gap-2">
          {SWATCHES.map((hex) => (
            <button
              key={hex}
              type="button"
              aria-label={hex}
              aria-pressed={color === hex}
              onClick={() => {
                set('color', hex);
                if (brand.mark) set('mark', null);
              }}
              className={cn(
                'size-7 rounded-lg ring-offset-2 ring-offset-background transition-shadow',
                color === hex && !brand.mark
                  ? 'ring-[1.5px] ring-foreground'
                  : 'hover:ring-[1.5px] hover:ring-border',
              )}
              style={{ background: hex, color: inkOn(hex) }}
            />
          ))}
        </div>
      </div>
    </>
  );
}

function GreetingStep({ draft, set }: Edit) {
  const { brand } = draft;
  return (
    <>
      <Row label={m.settings_field_headline()}>
        <Input
          value={brand.headline}
          autoFocus
          placeholder={m.signin_title_sign_in()}
          onChange={(e) => set('headline', e.target.value)}
        />
      </Row>
      <Row label={m.settings_field_welcome()}>
        <Textarea value={brand.welcome} rows={2} onChange={(e) => set('welcome', e.target.value)} />
      </Row>
    </>
  );
}

function HelpStep({ draft, set }: Edit) {
  const { brand } = draft;
  return (
    <>
      <Row label={m.common_term_email()}>
        <Input
          type="email"
          value={brand.supportEmail}
          autoFocus
          placeholder={m.settings_field_support_email_placeholder()}
          onChange={(e) => set('supportEmail', e.target.value)}
        />
      </Row>
      <Row label={m.settings_field_support_url()}>
        <Input
          type="url"
          value={brand.supportUrl}
          placeholder={m.settings_field_url_placeholder()}
          onChange={(e) => set('supportUrl', e.target.value)}
        />
      </Row>
    </>
  );
}

export type Step = {
  title: () => string;
  text: () => string;
  focus: Focus;
  Body: (edit: Edit) => ReactNode;
};

export const STEPS: [Step, ...Step[]] = [
  {
    title: m.settings_title_setup_name,
    text: m.settings_text_setup_name,
    focus: 'brand',
    Body: NameStep,
  },
  {
    title: m.settings_title_setup_logo,
    text: m.settings_text_setup_logo,
    focus: 'brand',
    Body: LogoStep,
  },
  {
    title: m.settings_title_setup_sign_in,
    text: m.settings_text_setup_sign_in,
    focus: 'greeting',
    Body: GreetingStep,
  },
  {
    title: m.settings_title_setup_support,
    text: m.settings_text_setup_support,
    focus: 'help',
    Body: HelpStep,
  },
];
