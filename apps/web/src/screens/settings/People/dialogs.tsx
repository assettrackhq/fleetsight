import { PASSWORD_MIN } from '@fleetsight/contract';
import type { TwoFactorStart, User } from '@/api';
import { Button } from '@/components/ui/button';
import { Input, Row } from '@/components/ui/field';
import { Confirm, Modal } from '@/components/ui/modal';
import { Problem } from '@/components/ui/notice';
import { m } from '@/paraglide/messages.js';
import {
  CurrentPasswordRow,
  TwoStepBody,
  TwoStepFooter,
  type TwoStepStage,
  twoStepTitle,
} from './twoStepParts';

export type { TwoStepStage };

export function PasswordDialog({
  changing,
  closePassword,
  busy,
  error,
  changePassword,
  current,
  setCurrent,
  next,
  setNext,
  again,
  setAgain,
}: {
  changing: boolean;
  closePassword: () => void;
  busy: boolean;
  error: string | null;
  changePassword: () => Promise<void>;
  current: string;
  setCurrent: (value: string) => void;
  next: string;
  setNext: (value: string) => void;
  again: string;
  setAgain: (value: string) => void;
}) {
  return (
    <Modal
      open={changing}
      onClose={closePassword}
      title={m.settings_dialog_change_password_title()}
      hint={m.settings_dialog_change_password_hint()}
      footer={
        <>
          <Button variant="ghost" size="sm" onClick={closePassword}>
            {m.common_button_cancel()}
          </Button>
          <Button
            variant="accent"
            size="sm"
            disabled={busy || !current || next.length < PASSWORD_MIN || next !== again}
            onClick={() => void changePassword()}
          >
            {m.settings_dialog_change_password_confirm()}
          </Button>
        </>
      }
    >
      <div className="grid gap-3">
        <Row label={m.settings_field_current_password()}>
          <Input
            type="password"
            autoComplete="current-password"
            autoFocus
            value={current}
            onChange={(e) => setCurrent(e.currentTarget.value)}
          />
        </Row>
        <Row label={m.settings_field_new_password()}>
          <Input
            type="password"
            autoComplete="new-password"
            value={next}
            onChange={(e) => setNext(e.currentTarget.value)}
          />
        </Row>
        <Row
          label={m.settings_field_new_password_again()}
          hint={again && next !== again ? m.settings_error_passwords_differ() : undefined}
        >
          <Input
            type="password"
            autoComplete="new-password"
            value={again}
            onChange={(e) => setAgain(e.currentTarget.value)}
          />
        </Row>
        <Problem error={error} />
      </div>
    </Modal>
  );
}

export function TwoStepDialog({
  stage,
  closeTwoStep,
  setStage,
  busy,
  error,
  confirmTwoStep,
  code,
  setCode,
  password,
  setPassword,
  fetchSecret,
  secret,
  copied,
  copyUri,
  copyCodes,
  backupCodes,
}: {
  stage: TwoStepStage | null;
  closeTwoStep: () => void;
  setStage: (stage: TwoStepStage) => void;
  busy: boolean;
  error: string | null;
  confirmTwoStep: () => Promise<void>;
  code: string;
  setCode: (value: string) => void;
  password: string;
  setPassword: (value: string) => void;
  fetchSecret: () => Promise<void>;
  secret: TwoFactorStart | null;
  copied: string | null;
  copyUri: () => Promise<void>;
  copyCodes: () => Promise<void>;
  backupCodes: string[];
}) {
  return (
    <Modal
      open={stage !== null}
      onClose={closeTwoStep}
      title={twoStepTitle(stage)}
      hint={stage === 'prove' ? m.settings_dialog_two_step_hint() : undefined}
      footer={
        <TwoStepFooter
          stage={stage}
          busy={busy}
          password={password}
          code={code}
          onClose={closeTwoStep}
          onStage={setStage}
          onFetch={() => void fetchSecret()}
          onConfirm={() => void confirmTwoStep()}
        />
      }
    >
      <TwoStepBody
        stage={stage}
        password={password}
        setPassword={setPassword}
        secret={secret}
        copied={copied}
        copyUri={copyUri}
        code={code}
        setCode={setCode}
        backupCodes={backupCodes}
        copyCodes={copyCodes}
      />
      <Problem error={error} />
    </Modal>
  );
}

export function RemoveDialog({
  dropping,
  setDropping,
  drop,
  busy,
}: {
  dropping: User | null;
  setDropping: (user: User | null) => void;
  drop: () => Promise<void>;
  busy: boolean;
}) {
  return (
    <Confirm
      open={dropping !== null}
      onClose={() => setDropping(null)}
      onConfirm={() => void drop()}
      title={
        dropping
          ? m.settings_dialog_remove_name({ name: dropping.name })
          : m.settings_dialog_remove_person()
      }
      verb={m.settings_dialog_remove_person_confirm()}
      danger
      busy={busy}
    />
  );
}

export function TurnOffDialog({
  turningOff,
  closeTurnOff,
  turnOffTwoStep,
  password,
  setPassword,
  busy,
  error,
}: {
  turningOff: boolean;
  closeTurnOff: () => void;
  turnOffTwoStep: () => Promise<void>;
  password: string;
  setPassword: (value: string) => void;
  busy: boolean;
  error: string | null;
}) {
  return (
    <Modal
      open={turningOff}
      onClose={closeTurnOff}
      title={m.settings_dialog_turn_off_title()}
      hint={m.settings_dialog_turn_off_hint()}
      footer={
        <>
          <Button variant="ghost" onClick={closeTurnOff}>
            {m.common_button_cancel()}
          </Button>
          <Button
            variant="danger"
            disabled={busy || !password}
            onClick={() => void turnOffTwoStep()}
          >
            {busy ? m.common_badge_working() : m.settings_dialog_turn_off_confirm()}
          </Button>
        </>
      }
    >
      <div className="grid gap-3">
        <CurrentPasswordRow value={password} onChange={setPassword} />
        <Problem error={error} />
      </div>
    </Modal>
  );
}
