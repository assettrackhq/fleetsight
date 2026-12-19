// Bringing a fleet in from a list: paste or pick a file, read what each row would do, then apply.
// The check and the write are the same request, so the preview is what the write does.

import type { UnitImported, UnitImportLine, UnitImportRow } from '@fleetsight/contract';
import { useRef, useState } from 'react';
import { api, useSend } from '@/api';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/field';
import { Modal } from '@/components/ui/modal';
import { Problem } from '@/components/ui/notice';
import { type Column, DataTable } from '@/components/ui/table';
import { m } from '@/paraglide/messages.js';
import { parseList } from './list';

type Line = UnitImportLine & { id: string; row: UnitImportRow };

export function ImportUnits({
  open,
  onClose,
  onDone,
}: {
  open: boolean;
  onClose: () => void;
  /// The units the list names, once written: the batch the commissioning table follows.
  onDone: (unitIds: string[]) => void;
}) {
  const [text, setText] = useState('');
  const [rows, setRows] = useState<UnitImportRow[] | null>(null);
  const [preview, setPreview] = useState<UnitImported | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  const { send, busy, error, clear } = useSend();
  const file = useRef<HTMLInputElement>(null);

  const edit = (next: string) => {
    setText(next);
    setPreview(null);
    setRefusal(null);
    clear();
  };

  // The text stays; a reopened dialog checks it again.
  const close = () => {
    if (busy) return;
    edit(text);
    onClose();
  };

  async function check() {
    const parsed = parseList(text);
    if ('error' in parsed) {
      setRefusal(
        parsed.error === 'no_ident'
          ? m.settings_error_import_no_ident()
          : m.settings_error_import_empty(),
      );
      return;
    }
    setRows(parsed.rows);
    const dry = await send(() =>
      api.post<UnitImported>('/vehicles/import', { rows: parsed.rows, dryRun: true }),
    );
    if (dry) setPreview(dry);
  }

  async function apply() {
    if (!rows) return;
    const done = await send(
      () => api.post<UnitImported>('/vehicles/import', { rows }),
      m.settings_receipt_units_imported({ count: writing }),
    );
    if (!done) return;
    edit('');
    onDone(done.lines.flatMap((l) => (l.unitId ? [l.unitId] : [])));
  }

  const lines: Line[] = (preview?.lines ?? []).map((line, i) => ({
    ...line,
    id: String(i),
    row: rows?.[i] ?? { ident: line.ident },
  }));
  const count = (o: UnitImportLine['outcome']) => lines.filter((l) => l.outcome === o).length;
  const writing = count('add') + count('update');

  const columns: Column<Line>[] = [
    {
      key: 'ident',
      header: m.common_term_device_id(),
      cell: (l) => <span className="font-mono">{l.ident || '—'}</span>,
    },
    { key: 'name', header: m.common_term_name(), cell: (l) => l.row.name ?? '' },
    { key: 'plate', header: m.common_term_plate(), cell: (l) => l.row.plate ?? '' },
    {
      key: 'outcome',
      header: '',
      cell: (l) => (
        <span className="flex flex-wrap gap-1">
          <Outcome line={l} />
          {l.knocking && l.outcome !== 'error' ? (
            <Badge tone="info">{m.settings_badge_on_air()}</Badge>
          ) : null}
        </span>
      ),
    },
  ];

  return (
    <Modal
      open={open}
      onClose={close}
      wide
      title={m.settings_dialog_import_title()}
      hint={m.settings_dialog_import_hint()}
      footer={
        <>
          <Button variant="ghost" disabled={busy} onClick={close}>
            {m.common_button_cancel()}
          </Button>
          {preview ? (
            <Button variant="primary" disabled={busy || writing === 0} onClick={() => void apply()}>
              {m.settings_button_import_apply({ count: writing })}
            </Button>
          ) : (
            <Button variant="primary" disabled={busy || !text.trim()} onClick={() => void check()}>
              {m.settings_button_import_check()}
            </Button>
          )}
        </>
      }
    >
      <div className="grid gap-3">
        <Problem error={refusal ?? error} />
        {preview ? (
          <>
            <p className="text-body text-muted-foreground">
              {m.settings_text_import_tally({
                add: count('add'),
                update: count('update'),
                same: count('same'),
                error: count('error'),
              })}
              {preview.newGroups.length
                ? ` ${m.settings_text_import_new_groups({ names: preview.newGroups.join(', ') })}`
                : ''}
            </p>
            <DataTable dense rows={lines} columns={columns} />
          </>
        ) : (
          <>
            <Textarea
              className="min-h-40 font-mono text-label"
              placeholder={m.settings_field_import_paste()}
              aria-label={m.settings_field_import_paste()}
              disabled={busy}
              value={text}
              onChange={(e) => edit(e.currentTarget.value)}
            />
            <div>
              <Button variant="outline" disabled={busy} onClick={() => file.current?.click()}>
                {m.settings_button_import_file()}
              </Button>
              <input
                ref={file}
                type="file"
                accept=".csv,.tsv,.txt,text/csv,text/tab-separated-values,text/plain"
                className="hidden"
                onChange={(e) => {
                  const picked = e.currentTarget.files?.[0];
                  e.currentTarget.value = '';
                  if (picked) void picked.text().then(edit);
                }}
              />
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}

function Outcome({ line }: { line: Line }) {
  switch (line.outcome) {
    case 'add':
      return <Badge tone="success">{m.settings_badge_import_add()}</Badge>;
    case 'update':
      return (
        <Badge tone="warning">
          {m.settings_badge_import_update({ fields: line.changes.join(', ') })}
        </Badge>
      );
    case 'same':
      return <Badge>{m.settings_badge_import_same()}</Badge>;
    default:
      return (
        <Badge tone="danger">{m.common_badge_import_error({ reason: line.error ?? '' })}</Badge>
      );
  }
}
