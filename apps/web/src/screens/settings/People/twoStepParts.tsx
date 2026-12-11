import type { TwoFactorStart } from '@/api';
import { Copy, Check as Tick } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Input, Row } from '@/components/ui/field';
import { m } from '@/paraglide/messages.js';

export type TwoStepStage = 'prove' | 'secret' | 'code' | 'codes';

export const twoStepTitle = (stage: TwoStepStage | null) => TITLES[stage ?? 'secret']();

const TITLES: Record<TwoStepStage | 'secret', () => string> = {
  codes: m.settings_dialog_backup_codes_title,
  code: m.settings_dialog_enter_code_title,
  prove: m.settings_dialog_type_password_title,
  secret: m.settings_dialog_set_up_two_step_title,
};

export function CurrentPasswordRow({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <Row label={m.settings_field_current_password()}>
      <Input
        type="password"
        autoComplete="current-password"
        autoFocus
        value={value}
        onChange={(e) => onChange(e.currentTarget.value)}
      />
    </Row>
  );
}

function CopyButton({
  done,
  label,
  onClick,
}: {
  done: boolean;
  label: string;
  onClick: () => void;
}) {
  return (
    <Button variant="outline" size="sm" onClick={onClick}>
      {done ? <Tick className="size-4" /> : <Copy className="size-4" />}
      {done ? m.common_receipt_copied() : label}
    </Button>
  );
}

function CancelAndNext({
  onCancel,
  onNext,
  label,
  disabled,
}: {
  onCancel: () => void;
  onNext: () => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <>
      <Button variant="ghost" size="sm" onClick={onCancel}>
        {m.common_button_cancel()}
      </Button>
      <Button variant="accent" size="sm" disabled={disabled} onClick={onNext}>
        {label}
      </Button>
    </>
  );
}

export function TwoStepFooter({
  stage,
  busy,
  password,
  code,
  onClose,
  onStage,
  onFetch,
  onConfirm,
}: {
  stage: TwoStepStage | null;
  busy: boolean;
  password: string;
  code: string;
  onClose: () => void;
  onStage: (stage: TwoStepStage) => void;
  onFetch: () => void;
  onConfirm: () => void;
}) {
  if (stage === 'prove')
    return (
      <CancelAndNext
        onCancel={onClose}
        onNext={onFetch}
        label={m.common_button_next()}
        disabled={busy || !password}
      />
    );
  if (stage === 'secret')
    return (
      <CancelAndNext
        onCancel={onClose}
        onNext={() => onStage('code')}
        label={m.common_button_next()}
      />
    );
  if (stage === 'code')
    return (
      <CancelAndNext
        onCancel={onClose}
        onNext={onConfirm}
        label={m.settings_dialog_two_step_confirm()}
        disabled={busy || !/^\d{6}$/.test(code)}
      />
    );
  return (
    <Button variant="accent" size="sm" onClick={onClose}>
      {m.common_button_done()}
    </Button>
  );
}

export function TwoStepBody({
  stage,
  password,
  setPassword,
  secret,
  copied,
  copyUri,
  code,
  setCode,
  backupCodes,
  copyCodes,
}: {
  stage: TwoStepStage | null;
  password: string;
  setPassword: (value: string) => void;
  secret: TwoFactorStart | null;
  copied: string | null;
  copyUri: () => Promise<void>;
  code: string;
  setCode: (value: string) => void;
  backupCodes: string[];
  copyCodes: () => Promise<void>;
}) {
  if (stage === 'prove') return <CurrentPasswordRow value={password} onChange={setPassword} />;
  if (stage === 'secret')
    return <SecretStep secret={secret} copied={copied === 'uri'} onCopy={() => void copyUri()} />;
  if (stage === 'code')
    return (
      <div className="grid gap-3">
        <Row label={m.settings_field_code()}>
          <Input
            inputMode="numeric"
            maxLength={6}
            autoFocus
            value={code}
            aria-label={m.settings_field_six_digit_code()}
            placeholder="000000"
            onChange={(e) => setCode(e.currentTarget.value)}
          />
        </Row>
      </div>
    );
  return (
    <div className="grid gap-3">
      <div className="grid grid-cols-2 gap-1.5">
        {backupCodes.map((backup) => (
          <span key={backup} className="tabular-nums rounded-md bg-muted/50 px-2 py-1 text-label">
            {backup}
          </span>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <CopyButton
          done={copied === 'codes'}
          label={m.settings_button_copy_all()}
          onClick={() => void copyCodes()}
        />
      </div>
    </div>
  );
}

function SecretStep({
  secret,
  copied,
  onCopy,
}: {
  secret: TwoFactorStart | null;
  copied: boolean;
  onCopy: () => void;
}) {
  return (
    <div className="grid gap-3">
      <Row label={m.settings_field_secret()}>
        <p className="tabular-nums text-body break-all">
          {secret ? secret.secret.replace(/(.{4})/g, '$1 ').trim() : ''}
        </p>
      </Row>
      <Row label={m.common_term_link()}>
        <div className="flex items-start gap-2">
          <p className="min-w-0 flex-1 text-label break-all text-muted-foreground">{secret?.uri}</p>
          <CopyButton done={copied} label={m.common_button_copy()} onClick={onCopy} />
        </div>
      </Row>
    </div>
  );
}
