// A driver's identifiers: the tachograph card, key or tag a vehicle reads to know who is driving.
// One that stops naming the driver is ended, not removed, so the trips it explained keep their driver.

import { useState } from 'react';
import { api, type DriverIdent, type DriverIdentBody, useSend } from '@/api';
import { CreditCard, Fingerprint, KeyRound, Plus } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Input, Row, Select } from '@/components/ui/field';
import { DateField } from '@/components/ui/field/date';
import { Modal } from '@/components/ui/modal';
import { Problem } from '@/components/ui/notice';
import { ActionRow, RowGroup } from '@/components/ui/setting-rows';
import { at, date } from '@/format';
import { m } from '@/paraglide/messages.js';
import { identKind } from './look';

const KINDS: DriverIdent['kind'][] = ['tacho_card', 'ibutton', 'rfid'];

const ICON = { tacho_card: CreditCard, ibutton: KeyRound, rfid: Fingerprint } as const;

function IdentRow({
  ident,
  onEnd,
  busy,
}: {
  ident: DriverIdent;
  /** Absent for a reader who may not write, and for one already ended. */
  onEnd?: () => void;
  busy: boolean;
}) {
  const Icon = ICON[ident.kind];
  return (
    <div className="flex items-start gap-2 px-2 py-1.5">
      <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <span>{identKind(ident.kind)}</span>
          <span className="font-mono text-label break-all">{ident.value}</span>
        </div>
        <div className="flex flex-wrap gap-x-3 text-label text-muted-foreground">
          {ident.issuingState ? (
            <span>{m.objects_text_ident_issued({ state: ident.issuingState })}</span>
          ) : null}
          {ident.expiresOn ? (
            <span>{m.objects_text_ident_expires({ day: date(ident.expiresOn) })}</span>
          ) : null}
          <span>
            {ident.validTo
              ? m.objects_text_valid_from_to({ from: at(ident.validFrom), to: at(ident.validTo) })
              : m.objects_text_valid_from({ from: at(ident.validFrom) })}
          </span>
        </div>
      </div>
      {onEnd && !ident.validTo ? (
        <Button size="sm" variant="outline" disabled={busy} onClick={onEnd}>
          {m.objects_button_end_ident()}
        </Button>
      ) : null}
    </div>
  );
}

function NewIdent({
  path,
  onClose,
  onMade,
}: {
  path: string;
  onClose: () => void;
  onMade: () => void;
}) {
  const { send, busy, error } = useSend();
  const [kind, setKind] = useState<DriverIdent['kind']>('tacho_card');
  const [value, setValue] = useState('');
  const [state, setState] = useState('');
  const [expires, setExpires] = useState('');
  // A tachograph card is named by its number and the state that issued it; a key or tag by its value alone.
  const card = kind === 'tacho_card';
  const ready = value.trim() !== '' && (!card || state.trim() !== '');

  const save = async () => {
    const body: DriverIdentBody = {
      kind,
      value: value.trim(),
      issuingState: card ? state.trim().toUpperCase() : null,
      expiresOn: card ? expires || null : null,
    };
    if (await send(() => api.post<DriverIdent>(`${path}/idents`, body))) onMade();
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={m.objects_dialog_new_ident_title()}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {m.common_button_cancel()}
          </Button>
          <Button variant="accent" disabled={busy || !ready} onClick={() => void save()}>
            {m.common_button_save()}
          </Button>
        </>
      }
    >
      <form
        className="grid gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (ready && !busy) void save();
        }}
      >
        <Problem error={error} />
        <Row label={m.common_term_type()}>
          <Select
            value={kind}
            aria-label={m.common_term_type()}
            onChange={(e) => setKind(e.currentTarget.value as DriverIdent['kind'])}
          >
            {KINDS.map((k) => (
              <option key={k} value={k}>
                {identKind(k)}
              </option>
            ))}
          </Select>
        </Row>
        <Row label={m.objects_field_ident_value()}>
          <Input
            autoFocus
            className="font-mono"
            value={value}
            onChange={(e) => setValue(e.currentTarget.value)}
          />
        </Row>
        {card ? (
          <>
            <Row label={m.objects_field_issuing_state()} hint={m.objects_tip_issuing_state()}>
              <Input
                maxLength={3}
                value={state}
                onChange={(e) => setState(e.currentTarget.value)}
              />
            </Row>
            <Row label={m.objects_field_expires_on()}>
              <DateField
                clearable
                placeholder={m.common_badge_none()}
                value={expires}
                onChange={(e) => setExpires(e.currentTarget.value)}
              />
            </Row>
          </>
        ) : null}
      </form>
    </Modal>
  );
}

export function DriverIdents({
  driverId,
  idents,
  mayWrite,
  onChanged,
}: {
  driverId: string;
  idents: DriverIdent[];
  mayWrite: boolean;
  onChanged: () => void;
}) {
  const path = `/drivers/${encodeURIComponent(driverId)}`;
  const { send, busy, error } = useSend();
  const [adding, setAdding] = useState(false);

  const end = async (ident: DriverIdent) => {
    const done = await send(
      () => api.post<DriverIdent>(`${path}/idents/${encodeURIComponent(ident.id)}/end`),
      m.objects_receipt_ident_ended(),
    );
    if (done) onChanged();
  };

  return (
    <RowGroup title={m.objects_panel_driver_idents()}>
      <Problem error={error} />
      {idents.length === 0 ? (
        <p className="px-2 py-1.5 text-label text-muted-foreground">
          {m.objects_empty_no_idents()}
        </p>
      ) : (
        idents.map((ident) => (
          <IdentRow
            key={ident.id}
            ident={ident}
            busy={busy}
            onEnd={mayWrite ? () => void end(ident) : undefined}
          />
        ))
      )}
      {mayWrite ? (
        <ActionRow
          icon={Plus}
          label={m.objects_button_add_ident()}
          onClick={() => setAdding(true)}
        />
      ) : null}
      {adding ? (
        <NewIdent
          path={path}
          onClose={() => setAdding(false)}
          onMade={() => {
            setAdding(false);
            onChanged();
          }}
        />
      ) : null}
    </RowGroup>
  );
}
