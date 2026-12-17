// The signed-in person's card and the dialogs behind it. Its writes are kept apart from the page's,
// so a refusal shows inside the dialog that asked, which covers the page's own error line.

import { useRef, useState } from 'react';
import { api, type TwoFactorConfirmed, type TwoFactorStart, type User, useSend } from '@/api';
import { m } from '@/paraglide/messages.js';
import { AccountCard } from './account';
import { PasswordDialog, TurnOffDialog, TwoStepDialog, type TwoStepStage } from './dialogs';

export function AccountSection({ mine, reload }: { mine: User | undefined; reload: () => void }) {
  const { send, busy, error, clear } = useSend();
  const [stage, setStage] = useState<TwoStepStage | null>(null);
  const [secret, setSecret] = useState<TwoFactorStart | null>(null);
  const [code, setCode] = useState('');
  const [backupCodes, setBackupCodes] = useState<string[]>([]);
  const [copied, setCopied] = useState<string | null>(null);
  const [copyError, setCopyError] = useState<string | null>(null);
  // The password typed to prove the account is this person's own, which the server asks for before
  // it hands over a second-step secret or takes one away.
  const [proof, setProof] = useState('');
  const [turningOff, setTurningOff] = useState(false);
  const [changing, setChanging] = useState(false);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  // Counts the times two-step was opened or closed, so a late answer does not reopen the dialog.
  const attempt = useRef(0);

  function resetTwoStep(to: TwoStepStage | null) {
    attempt.current += 1;
    clear();
    setStage(to);
    setSecret(null);
    setCode('');
    setBackupCodes([]);
    setCopied(null);
    setCopyError(null);
    setProof('');
  }

  /** The secret arrives only against the password, so the first stage is the one that asks for it. */
  async function fetchSecret() {
    const asked = attempt.current;
    const started = await send(() =>
      api.post<TwoFactorStart>('/auth/2fa/start', { password: proof }),
    );
    if (!started || asked !== attempt.current) return;
    setSecret(started);
    setStage('secret');
  }

  async function confirmTwoStep() {
    const asked = attempt.current;
    const confirmed = await send(() => api.post<TwoFactorConfirmed>('/auth/2fa/confirm', { code }));
    if (!confirmed) return;
    // The list is what the card's badge reads, and the codes stage can be closed without Done.
    reload();
    // The second step is on now and these codes are shown once, so a closed dialog opens again.
    if (asked !== attempt.current) setCode('');
    setBackupCodes(confirmed.backupCodes);
    setStage('codes');
  }

  function openTurnOff(open: boolean) {
    clear();
    setProof('');
    setTurningOff(open);
  }

  function openPassword(open: boolean) {
    clear();
    setCurrent('');
    setNext('');
    setAgain('');
    setChanging(open);
  }

  async function turnOffTwoStep() {
    const off = await send(
      () => api.post('/auth/2fa/off', { password: proof }),
      m.settings_receipt_two_step_off(),
    );
    if (!off) return;
    openTurnOff(false);
    reload();
  }

  async function changePassword() {
    const changed = await send(
      () => api.post('/auth/password', { current, next }),
      m.settings_receipt_password_changed(),
    );
    if (changed) openPassword(false);
  }

  async function copy(text: string, what: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(what);
      setCopyError(null);
    } catch {
      setCopyError(m.common_error_copy());
    }
  }

  async function copyUri() {
    if (secret) await copy(secret.uri, 'uri');
  }

  async function copyCodes() {
    await copy(backupCodes.join('\n'), 'codes');
  }

  return (
    <>
      <AccountCard
        mine={mine}
        busy={busy}
        setChanging={openPassword}
        startTwoStep={() => resetTwoStep('prove')}
        setTurningOff={openTurnOff}
      />

      <PasswordDialog
        changing={changing}
        closePassword={() => openPassword(false)}
        busy={busy}
        error={error}
        changePassword={changePassword}
        current={current}
        setCurrent={setCurrent}
        next={next}
        setNext={setNext}
        again={again}
        setAgain={setAgain}
      />

      <TwoStepDialog
        stage={stage}
        closeTwoStep={() => resetTwoStep(null)}
        setStage={setStage}
        busy={busy}
        error={error ?? copyError}
        confirmTwoStep={confirmTwoStep}
        code={code}
        setCode={setCode}
        password={proof}
        setPassword={setProof}
        fetchSecret={fetchSecret}
        secret={secret}
        copied={copied}
        copyUri={copyUri}
        copyCodes={copyCodes}
        backupCodes={backupCodes}
      />

      <TurnOffDialog
        turningOff={turningOff}
        closeTurnOff={() => openTurnOff(false)}
        turnOffTwoStep={turnOffTwoStep}
        password={proof}
        setPassword={setProof}
        busy={busy}
        error={error}
      />
    </>
  );
}
