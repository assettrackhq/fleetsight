// Zones from a KML or KMZ file: pick it, read what it holds, then add each as a zone. Each is its
// own request, so a zone the server refuses says why on its row while the rest are added. A file
// with lines asks for their width, as KML has none to give.

import { useRef, useState } from 'react';
import { api, say, type Zone } from '@/api';
import { PAINT } from '@/components/domain/vehicle-paint';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input, Row } from '@/components/ui/field';
import { Modal } from '@/components/ui/modal';
import { Problem } from '@/components/ui/notice';
import { type Column, DataTable } from '@/components/ui/table';
import { type KmlZone, readZoneFile } from '@/domain/kml';
import { type FileProblem, ImportProblem } from '@/domain/zip';
import { m } from '@/paraglide/messages.js';
import { kindName } from './look';

/** Waiting, added, or the server's refusal. */
type Line = KmlZone & { id: string; outcome: 'waiting' | 'added' | { refused: string } };

const PROBLEMS: Record<FileProblem, (problem: ImportProblem) => string> = {
  bad_line: ({ zone }) =>
    m.objects_error_kml_bad_line({
      zone: zone?.name || m.objects_text_import_zone_name({ n: zone?.n ?? 1 }),
    }),
  not_xml: () => m.objects_error_kml_not_xml(),
  not_zip: () => m.objects_error_kml_not_zip(),
  no_kml: () => m.objects_error_kml_no_kml(),
  zip_method: () => m.objects_error_kml_zip_method(),
  no_polygons: () => m.objects_error_kml_no_polygons(),
  bad_ring: ({ zone }) =>
    m.objects_error_kml_bad_ring({
      zone: zone?.name || m.objects_text_import_zone_name({ n: zone?.n ?? 1 }),
    }),
};

export function ImportZones({ onDone }: { onDone: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<string | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [width, setWidth] = useState('');
  const waiting = lines.filter((l) => l.outcome === 'waiting');
  const widthM = Number(width.replace(',', '.'));
  const needsWidth = waiting.some((l) => l.shape.kind === 'line');

  const pick = async (picked: File) => {
    setFile(picked.name);
    setLines([]);
    setProblem(null);
    setWidth('');
    try {
      const zones = await readZoneFile(picked);
      setLines(
        zones.map((z, i) => ({
          ...z,
          name: z.name || m.objects_text_import_zone_name({ n: i + 1 }),
          id: String(i),
          outcome: 'waiting',
        })),
      );
    } catch (failed) {
      setProblem(
        failed instanceof ImportProblem
          ? PROBLEMS[failed.code](failed)
          : m.objects_error_kml_not_xml(),
      );
    }
  };

  const close = () => {
    if (busy) return;
    setFile(null);
  };

  async function apply() {
    setBusy(true);
    let added = 0;
    for (const line of waiting) {
      let outcome: Line['outcome'];
      try {
        await api.post<Zone>('/zones', {
          name: line.name,
          shape: line.shape.kind === 'line' ? { ...line.shape, widthM } : line.shape,
          colour: line.colour ?? PAINT.blue,
          description: line.description,
        });
        outcome = 'added';
        added += 1;
      } catch (failed) {
        outcome = { refused: (failed as Error).message };
      }
      setLines((all) => all.map((l) => (l.id === line.id ? { ...l, outcome } : l)));
    }
    setBusy(false);
    onDone();
    if (added === waiting.length) {
      say(m.objects_receipt_zones_imported({ count: added }));
      close();
    }
  }

  const columns: Column<Line>[] = [
    {
      key: 'name',
      header: m.common_term_name(),
      cell: (l) => (
        <span className="flex items-center gap-2 font-medium">
          <span
            className="size-2.5 shrink-0 rounded-full"
            style={{ background: l.colour ?? PAINT.blue }}
          />
          {l.name}
        </span>
      ),
    },
    { key: 'kind', header: m.common_term_type(), cell: (l) => kindName(l.shape.kind) },
    {
      key: 'outcome',
      header: '',
      cell: (l) =>
        l.outcome === 'waiting' ? null : l.outcome === 'added' ? (
          <Badge tone="success">{m.objects_badge_import_added()}</Badge>
        ) : (
          <Badge tone="danger">{m.common_badge_import_error({ reason: l.outcome.refused })}</Badge>
        ),
    },
  ];

  return (
    <>
      <Button onClick={() => input.current?.click()}>{m.objects_button_import_zones()}</Button>
      <input
        ref={input}
        type="file"
        accept=".kml,.kmz,application/vnd.google-earth.kml+xml,application/vnd.google-earth.kmz"
        className="hidden"
        onChange={(e) => {
          const picked = e.currentTarget.files?.[0];
          e.currentTarget.value = '';
          if (picked) void pick(picked);
        }}
      />
      <Modal
        open={file !== null}
        onClose={close}
        wide
        title={m.objects_dialog_import_zones_title({ file: file ?? '' })}
        footer={
          <>
            <Button variant="ghost" disabled={busy} onClick={close}>
              {waiting.length === lines.length ? m.common_button_cancel() : m.common_button_close()}
            </Button>
            {waiting.length ? (
              <Button
                variant="primary"
                disabled={busy || (needsWidth && !(widthM > 0))}
                onClick={() => void apply()}
              >
                {m.objects_button_import_zones_apply({ count: waiting.length })}
              </Button>
            ) : null}
          </>
        }
      >
        <div className="grid gap-3">
          <Problem error={problem} />
          {needsWidth ? (
            <Row label={m.objects_field_width_metres()} className="max-w-48">
              <Input
                inputMode="decimal"
                disabled={busy}
                value={width}
                onChange={(e) => setWidth(e.currentTarget.value)}
              />
            </Row>
          ) : null}
          {lines.length ? <DataTable rows={lines} columns={columns} /> : null}
        </div>
      </Modal>
    </>
  );
}
