// The organisation's own name, marks, colour and words on every page this install serves, edited
// row by row once the first setup is behind. A change is sent once the control under the pointer settles, so a colour dragged across the picker is one
// write and one audit row rather than fifty.

import type { Brand } from '@fleetsight/contract';
import { useEffect, useRef, useState } from 'react';
import { can } from '@/access';
import { api, type Settings, type SettingsPatch, useLoad, useSend } from '@/api';
import { brandChanged } from '@/app/brand';
import { SETTLE_MS } from '@/app/settle';
import {
  FileText,
  Fingerprint,
  Hash,
  ImageIcon,
  Info,
  LifeBuoy,
  Mail,
  MessageSquareText,
  Moon,
  Palette,
  Phone,
  Shield,
  Square,
  Tag,
  Type,
} from '@/components/icons';
import { Skeleton } from '@/components/ui/feedback';
import { Problem } from '@/components/ui/notice';
import { ColourRow, RowSection, SwitchRow, TextRow } from '@/components/ui/setting-rows';
import { m } from '@/paraglide/messages.js';
import { useMe } from '../Shell';
import { ImageRow } from './rows';
import type { Draft } from './Steps';
import { oneAtATime } from './saver';

export function BrandSettings() {
  const me = useMe();
  const { data, error: loadError, reload } = useLoad<Settings>('/settings');
  const { send, error } = useSend();
  const mayWrite = can(me, 'settings.write');
  const [draft, setDraft] = useState<Draft | null>(null);
  const waiting = useRef<SettingsPatch>({});
  const later = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    if (data && !draft) setDraft({ installName: data.installName, brand: data.brand });
  }, [data, draft]);

  const write = useRef(async (_: SettingsPatch) => {});
  write.current = async (patch) => {
    const saved = await send(() => api.put('/settings', patch), m.common_receipt_saved());
    // A refusal leaves the draft showing what was not kept, so it starts again from the row,
    // unless newer edits still wait to be sent from it.
    if (saved === undefined && Object.keys(waiting.current).length === 0) setDraft(null);
    brandChanged();
    reload();
  };
  const [save] = useState(() =>
    oneAtATime(
      () => {
        const patch = waiting.current;
        waiting.current = {};
        return Object.keys(patch).length === 0 ? null : patch;
      },
      (patch: SettingsPatch) => write.current(patch),
    ),
  );
  const flush = () => {
    clearTimeout(later.current);
    void save();
  };
  const leave = useRef(flush);
  leave.current = flush;
  useEffect(() => () => leave.current(), []);

  if (!data || !draft)
    return loadError ? <Problem error={loadError} /> : <Skeleton className="h-64 w-full" />;

  const settle = () => {
    clearTimeout(later.current);
    later.current = setTimeout(flush, SETTLE_MS);
  };
  const setName = (installName: string) => {
    setDraft((now) => now && { ...now, installName });
    waiting.current = { ...waiting.current, installName };
    settle();
  };
  const set = <K extends keyof Brand>(key: K, value: Brand[K]) => {
    // An upload answers after other edits, so the change is applied to the draft of that moment.
    setDraft((now) => now && { ...now, brand: { ...now.brand, [key]: value } });
    waiting.current = { ...waiting.current, brand: { ...waiting.current.brand, [key]: value } };
    settle();
  };
  const { brand } = draft;
  const off = !mayWrite;
  const text = (key: keyof Brand) => (value: string) => set(key, value);

  return (
    <>
      <Problem error={error} />
      <div className="grid gap-4">
        <RowSection title={m.settings_panel_brand_identity()}>
          <TextRow
            icon={Tag}
            label={m.settings_field_brand_name()}
            value={draft.installName}
            disabled={off}
            onChange={setName}
          />
          <TextRow
            icon={Type}
            label={m.settings_field_short_name()}
            value={brand.shortName}
            placeholder={draft.installName}
            disabled={off}
            onChange={text('shortName')}
          />
          <ImageRow
            icon={ImageIcon}
            label={m.settings_field_logo()}
            value={brand.logo}
            disabled={off}
            onChange={(v) => set('logo', v)}
          />
          <ImageRow
            icon={Moon}
            label={m.settings_field_logo_dark()}
            value={brand.logoDark}
            dark
            disabled={off}
            onChange={(v) => set('logoDark', v)}
          />
          <ImageRow
            icon={Square}
            label={m.settings_field_mark()}
            value={brand.mark}
            disabled={off}
            onChange={(v) => set('mark', v)}
          />
          <TextRow
            icon={Hash}
            label={m.settings_field_monogram()}
            value={brand.monogram}
            placeholder={m.settings_field_monogram_placeholder()}
            disabled={off}
            onChange={text('monogram')}
          />
        </RowSection>
        <RowSection title={m.settings_panel_brand_colour()}>
          <ColourRow
            icon={Palette}
            label={m.settings_field_brand_colour()}
            value={brand.color}
            fallback={m.settings_text_console_blue()}
            disabled={off}
            onChange={(v) => set('color', v)}
          />
          <ColourRow
            icon={Moon}
            label={m.settings_field_brand_colour_dark()}
            value={brand.colorDark}
            fallback={m.settings_text_same_as_light()}
            unset={brand.color ?? undefined}
            disabled={off}
            onChange={(v) => set('colorDark', v)}
          />
        </RowSection>
        <RowSection title={m.settings_panel_brand_sign_in()}>
          <TextRow
            icon={Fingerprint}
            label={m.settings_field_headline()}
            value={brand.headline}
            placeholder={m.signin_title_sign_in()}
            disabled={off}
            onChange={text('headline')}
          />
          <TextRow
            icon={MessageSquareText}
            label={m.settings_field_welcome()}
            value={brand.welcome}
            disabled={off}
            onChange={text('welcome')}
          />
          <SwitchRow
            icon={Info}
            label={m.settings_field_powered_by()}
            checked={brand.poweredBy}
            disabled={off}
            onChange={(v) => set('poweredBy', v)}
          />
        </RowSection>
        <RowSection title={m.settings_panel_brand_support()}>
          <TextRow
            icon={Mail}
            label={m.common_term_email()}
            value={brand.supportEmail}
            type="email"
            disabled={off}
            onChange={text('supportEmail')}
          />
          <TextRow
            icon={Phone}
            label={m.settings_field_support_phone()}
            value={brand.supportPhone}
            disabled={off}
            onChange={text('supportPhone')}
          />
          <TextRow
            icon={LifeBuoy}
            label={m.settings_field_support_url()}
            value={brand.supportUrl}
            placeholder={m.settings_field_url_placeholder()}
            mono
            disabled={off}
            onChange={text('supportUrl')}
          />
          <TextRow
            icon={Shield}
            label={m.settings_field_privacy_url()}
            value={brand.privacyUrl}
            placeholder={m.settings_field_url_placeholder()}
            mono
            disabled={off}
            onChange={text('privacyUrl')}
          />
          <TextRow
            icon={FileText}
            label={m.settings_field_terms_url()}
            value={brand.termsUrl}
            placeholder={m.settings_field_url_placeholder()}
            mono
            disabled={off}
            onChange={text('termsUrl')}
          />
        </RowSection>
      </div>
    </>
  );
}
