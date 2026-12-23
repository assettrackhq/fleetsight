// Where an API key may be used from: the dialog that sets it, and the one line that says it. Account
// opens it on a person's own key and Settings on anyone's.

import { COUNTRIES } from '@routly/contract';
import { useId, useState } from 'react';
import { type ApiKey, api, useSend } from '@/api';
import { MapPin } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Label, Textarea } from '@/components/ui/field';
import { Modal } from '@/components/ui/modal';
import { Problem } from '@/components/ui/notice';
import { PickManyRow, SectionRows } from '@/components/ui/setting-rows';
import { country } from '@/format';
import { m } from '@/paraglide/messages.js';
import { CountryCredit } from './CountryCredit';

/** "2 IP ranges, 1 country", or null for a key that works from anywhere. */
export function restrictionsOf(key: Pick<ApiKey, 'ranges' | 'countries'>): string | null {
  const parts = [
    key.ranges.length > 0 ? m.common_text_key_ranges({ count: key.ranges.length }) : null,
    key.countries.length > 0 ? m.common_text_key_countries({ count: key.countries.length }) : null,
  ].filter((part) => part !== null);
  return parts.length > 0 ? parts.join(', ') : null;
}

/** An expired key cannot be restricted: the server answers as if it were not there. */
export const expired = (key: Pick<ApiKey, 'expiresAt'>): boolean =>
  key.expiresAt !== null && Date.parse(key.expiresAt) <= Date.now();

/** One range a line; a pasted list may use commas or spaces instead. */
export const rangesIn = (text: string): string[] => text.split(/[\s,]+/).filter(Boolean);

export function KeyRestrictionsDialog({
  apiKey,
  path,
  credit,
  onClose,
  onSaved,
}: {
  apiKey: ApiKey;
  /** The route the key is changed at: the person's own or everyone's. */
  path: '/auth/keys' | '/keys';
  /** Whether the countries come from DB-IP, which asks for its link. */
  credit: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { send, busy, error } = useSend();
  const [ranges, setRanges] = useState(apiKey.ranges.join('\n'));
  const [countries, setCountries] = useState(apiKey.countries);
  const [options] = useState(() =>
    COUNTRIES.map((code) => ({ value: code, label: country(code) })).sort((a, b) =>
      a.label.localeCompare(b.label),
    ),
  );
  const field = useId();

  async function save() {
    const saved = await send(
      () => api.patch<ApiKey>(`${path}/${apiKey.id}`, { ranges: rangesIn(ranges), countries }),
      m.common_receipt_key_restrictions({ name: apiKey.name }),
    );
    if (!saved) return;
    onSaved();
    onClose();
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={m.common_dialog_key_restrictions({ name: apiKey.name })}
      footer={
        <>
          <Button variant="ghost" size="sm" onClick={onClose}>
            {m.common_button_cancel()}
          </Button>
          <Button variant="accent" size="sm" disabled={busy} onClick={() => void save()}>
            {m.common_button_save()}
          </Button>
        </>
      }
    >
      <div className="grid gap-4">
        <div className="grid gap-1.5">
          <Label htmlFor={field}>{m.common_field_key_ranges()}</Label>
          <Textarea
            id={field}
            className="font-mono text-label"
            placeholder={'203.0.113.0/24\n2001:db8::/32'}
            spellCheck={false}
            value={ranges}
            onChange={(e) => setRanges(e.currentTarget.value)}
          />
          <p className="text-label text-muted-foreground">{m.common_tip_key_ranges()}</p>
        </div>
        <div className="grid gap-1.5">
          {/* The row's own padding is outside, so its icon lines up with the field above. */}
          <div className="-mx-4">
            <SectionRows className="py-0">
              <PickManyRow
                icon={MapPin}
                label={m.common_field_key_countries()}
                options={options}
                value={countries}
                onChange={setCountries}
              />
            </SectionRows>
          </div>
          <p className="text-label text-muted-foreground">{m.common_tip_key_countries()}</p>
          {credit ? <CountryCredit className="text-label" /> : null}
        </div>
        <p className="text-label text-muted-foreground">{m.common_tip_key_restrictions()}</p>
        <Problem error={error} />
      </div>
    </Modal>
  );
}
