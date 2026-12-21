// The secret a webhook address signs with, shown on request and rolled from here; the server keeps
// one per address, so every alert posting to the same url shows the same secret.

import type { WebhookSecret } from '@fleetsight/contract';
import { useState } from 'react';
import { ApiError, api, useSend } from '@/api';
import { KeyRound, RotateCcw } from '@/components/icons';
import { Problem } from '@/components/ui/notice';
import { ActionRow, ValueRow } from '@/components/ui/setting-rows';
import { at } from '@/format';
import { m } from '@/paraglide/messages.js';

export function HookSecretRows({ url, disabled }: { url: string; disabled: boolean }) {
  const { send, busy, error } = useSend();
  const [shown, setShown] = useState<WebhookSecret | null>(null);
  const [unsaved, setUnsaved] = useState(false);
  const reveal = async () => {
    setUnsaved(false);
    try {
      setShown(await api.post<WebhookSecret>('/webhooks/secret', { url }));
    } catch (failed) {
      if (failed instanceof ApiError && failed.status === 404) setUnsaved(true);
      else throw failed;
    }
  };
  const roll = async () => {
    const rolled = await send(
      () => api.post<WebhookSecret>('/webhooks/roll', { url }),
      m.settings_receipt_secret_rolled(),
    );
    if (rolled) setShown(rolled);
  };
  if (!url) return null;
  if (!shown)
    return (
      <>
        <ActionRow
          icon={KeyRound}
          label={m.settings_field_signing_secret()}
          value={unsaved ? m.settings_text_secret_save_first() : m.common_button_show()}
          onClick={() => void send(reveal)}
          disabled={disabled || busy}
        />
        <Problem error={error} />
      </>
    );
  return (
    <>
      <ValueRow
        icon={KeyRound}
        label={m.settings_field_signing_secret()}
        value={<span className="font-mono">{shown.secret}</span>}
        copy={shown.secret}
      />
      <ActionRow
        icon={RotateCcw}
        label={m.settings_button_roll_secret()}
        value={
          shown.previousUntil
            ? m.settings_text_old_secret_until({ until: at(shown.previousUntil) })
            : ''
        }
        onClick={() => void roll()}
        disabled={disabled || busy}
      />
      <Problem error={error} />
    </>
  );
}
