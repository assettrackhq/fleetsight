// One person's own zone. Default clears it and inherits the organization's explicit zone,
// or the browser/UTC choice the server already named in `me`.

import { zoneNamed } from '@routly/contract/plain';
import { useMemo } from 'react';
import { api, useSend } from '@/api';
import { Clock } from '@/components/icons';
import { Problem } from '@/components/ui/notice';
import { PickRow } from '@/components/ui/setting-rows';
import { zoneOptions } from '@/domain/zones';
import { m } from '@/paraglide/messages.js';
import { BROWSER_ZONE } from '@/readerZone';
import type { AccountProps } from '@/screens/account';

const DEFAULT = '';

export function TimeZoneRows({ me, refresh }: AccountProps) {
  const { send, busy, error } = useSend();
  // readerTimezone is already personal when a choice is saved, so clearing cannot inherit it.
  const browser = zoneNamed(BROWSER_ZONE) ?? 'UTC';
  const inherited = me.organizationTimezone ?? browser;
  const options = useMemo(
    () => [
      { value: DEFAULT, label: m.settings_select_time_zone_default({ zone: inherited }) },
      ...zoneOptions(me.timezone ?? inherited),
    ],
    [inherited, me.timezone],
  );

  async function keep(value: string) {
    const timezone = value === DEFAULT ? null : value;
    if (busy || timezone === me.timezone) return;
    const saved = await send(
      () => api.put('/auth/timezone', { timezone }),
      m.common_receipt_saved(),
    );
    /// The refreshed answer adopts both the personal field and the shared reader zone atomically.
    if (saved !== undefined) refresh();
  }

  return (
    <>
      <Problem error={error && m.settings_error_timezone_save()} />
      <PickRow
        icon={Clock}
        label={m.settings_field_time_zone()}
        options={options}
        value={me.timezone ?? DEFAULT}
        disabled={busy}
        onChange={(value) => void keep(value)}
      />
    </>
  );
}
