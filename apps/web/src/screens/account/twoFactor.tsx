// Two-factor: its state, and the dialogs that turn it on or off. Each write keeps its refusal
// inside the dialog that asked.

import { useRef, useState } from 'react';
import { api, say, type TwoFactorConfirmed, type TwoFactorStart, useSend } from '@/api';
import { Ban, ShieldCheck } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';
import { Problem } from '@/components/ui/notice';
import { ActionRow, ValueRow } from '@/components/ui/setting-rows';
import { m } from '@/paraglide/messages.js';
import {
  CurrentPasswordRow,
  TwoStepBody,
  TwoStepFooter,
  type TwoStepStage,
  twoStepTitle,
} from '../settings/People/twoStepParts';
import type { AccountProps } from '.';

export function TwoFactorSection({ me, refresh }: AccountProps) {
  const { send, busy, error, clear } = useSend();
  const [stage, setStage] = useState<TwoStepStage | null>(null);
  const [turningOff, setTurningOff] = useState(false);
  const [secret, setSecret] = useState<TwoFactorStart | null>(null);
  const [code, setCode] = useState('');
  const [backupCodes, setBackupCodes] = useState<string[]>([]);
  const [copied, setCopied] = useState<string | null>(null);
  const [copyError, setCopyError] = useState<string | null>(null);
  // The password typed to prove the account is theirs, which the server asks for both ways.
  const [proof, setProof] = useState('');
  // Counts opens and closes, so a late answer does not reopen a dialog that was closed.
  const attempt = useRef(0);

  function reset(to: TwoStepStage | null, off = false) {
    attempt.current += 1;
    clear();
    setStage(to);
    setTurningOff(off);
    setSecret(null);
    setCode('');
    setBackupCodes([]);
    setCopied(null);
    setCopyError(null);
    setProof('');
  }

  async function fetchSecret() {
    const asked = attempt.current;
    const started = await send(() =>
      api.post<TwoFactorStart>('/auth/2fa/start', { password: proof }),
    );
    if (!started || asked !== attempt.current) return;
    setSecret(started);
    setStage('secret');
  }

  async function confirm() {
    const asked = attempt.current;
    const confirmed = await send(() => api.post<TwoFactorConfirmed>('/auth/2fa/confirm', { code }));
    if (!confirmed) return;
    refresh();
    say(m.account_receipt_two_factor_on());
    // These codes are shown once, so a dialog closed meanwhile opens again.
    if (asked !== attempt.current) setCode('');
    setBackupCodes(confirmed.backupCodes);
    setStage('codes');
  }

  async function turnOff() {
    const off = await send(
      () => api.post('/auth/2fa/off', { password: proof }),
      m.account_receipt_two_factor_off(),
    );
    if (!off) return;
    reset(null);
    refresh();
  }

  async function copy(text: string, key: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(key);
      setCopyError(null);
    } catch {
      setCopyError(m.common_error_copy());
    }
  }

  return (
    <>
      <ValueRow
        icon={ShieldCheck}
        label={m.common_term_status()}
        value={me.twoFactor ? m.common_badge_on() : m.common_badge_off()}
      />
      {me.twoFactor ? (
        <ActionRow
          icon={Ban}
          label={m.account_button_turn_off()}
          danger
          disabled={busy}
          onClick={() => reset(null, true)}
        />
      ) : (
        <ActionRow
          icon={ShieldCheck}
          label={m.account_button_turn_on()}
          disabled={busy}
          onClick={() => reset('prove')}
        />
      )}

      <Modal
        open={stage !== null}
        onClose={() => reset(null)}
        title={twoStepTitle(stage)}
        footer={
          <TwoStepFooter
            stage={stage}
            busy={busy}
            password={proof}
            code={code}
            onClose={() => reset(null)}
            onStage={setStage}
            onFetch={() => void fetchSecret()}
            onConfirm={() => void confirm()}
          />
        }
      >
        <TwoStepBody
          stage={stage}
          password={proof}
          setPassword={setProof}
          secret={secret}
          copied={copied}
          copyUri={() => copy(secret?.uri ?? '', 'uri')}
          code={code}
          setCode={setCode}
          backupCodes={backupCodes}
          copyCodes={() => copy(backupCodes.join('\n'), 'codes')}
        />
        <Problem error={error ?? copyError} />
      </Modal>

      <Modal
        open={turningOff}
        onClose={() => reset(null)}
        title={m.account_dialog_turn_off_two_factor_title()}
        footer={
          <>
            <Button variant="ghost" onClick={() => reset(null)}>
              {m.common_button_cancel()}
            </Button>
            <Button variant="danger" disabled={busy || !proof} onClick={() => void turnOff()}>
              {busy ? m.common_badge_working() : m.account_button_turn_off()}
            </Button>
          </>
        }
      >
        <div className="grid gap-3">
          <CurrentPasswordRow value={proof} onChange={setProof} />
          <Problem error={error} />
        </div>
      </Modal>
    </>
  );
}
