// Zones from a KML or KMZ file: pick it, read what it holds, then add each as a zone. Each is its
// own request, so a zone the server refuses says why on its row while the rest are added.

import { useRef, useState } from 'react';
import { api, say, type Zone } from '@/api';
import { PAINT } from '@/components/domain/vehicle-paint';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';
import { Problem } from '@/components/ui/notice';
import { type Column, DataTable } from '@/components/ui/table';
import { type KmlZone, readZoneFile } from '@/domain/kml';
import { type FileProblem, ImportProblem } from '@/domain/zip';
import { m } from '@/paraglide/messages.js';

/** Waiting, added, or the server's refusal. */
type Line = KmlZone & { id: string; outcome: 'waiting' | 'added' | { refused: string } };

const PROBLEMS: Record<FileProblem, (problem: ImportProblem) => string> = {
  not_xml: () => m.settings_error_kml_not_xml(),
  not_zip: () => m.settings_error_kml_not_zip(),
  no_kml: () => m.settings_error_kml_no_kml(),
  zip_method: () => m.settings_error_kml_zip_method(),
  no_polygons: () => m.settings_error_kml_no_polygons(),
  bad_ring: ({ zone }) =>
    m.settings_error_kml_bad_ring({
      zone: zone?.name || m.settings_text_import_zone_name({ n: zone?.n ?? 1 }),
    }),
};

export function ImportZones({ onDone }: { onDone: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<string | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const waiting = lines.filter((l) => l.outcome === 'waiting');

  const pick = async (picked: File) => {
    setFile(picked.name);
    setLines([]);
    setProblem(null);
    try {
      const zones = await readZoneFile(picked);
      setLines(
        zones.map((z, i) => ({
          ...z,
          name: z.name || m.settings_text_import_zone_name({ n: i + 1 }),
          id: String(i),
          outcome: 'waiting',
        })),
      );
    } catch (failed) {
      setProblem(
        failed instanceof ImportProblem
          ? PROBLEMS[failed.code](failed)
          : m.settings_error_kml_not_xml(),
      );
    }
  };

  const close = () => setFile(null);

  async function apply() {
    setBusy(true);
    let added = 0;
    for (const line of waiting) {
      let outcome: Line['outcome'];
      try {
        await api.post<Zone>('/zones', {
          name: line.name,
          shape: { kind: 'polygon', parts: line.parts },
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
      say(m.settings_receipt_zones_imported({ count: added }));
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
    { key: 'parts', header: m.settings_term_parts(), align: 'right', cell: (l) => l.parts.length },
    {
      key: 'holes',
      header: m.settings_term_holes(),
      align: 'right',
      cell: (l) => l.parts.reduce((n, p) => n + p.holes.length, 0),
    },
    {
      key: 'outcome',
      header: '',
      cell: (l) =>
        l.outcome === 'waiting' ? null : l.outcome === 'added' ? (
          <Badge tone="success">{m.settings_badge_import_added()}</Badge>
        ) : (
          <Badge tone="danger">
            {m.settings_badge_import_error({ reason: l.outcome.refused })}
          </Badge>
        ),
    },
  ];

  return (
    <>
      <Button onClick={() => input.current?.click()}>{m.settings_button_import_zones()}</Button>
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
        title={m.settings_dialog_import_zones_title({ file: file ?? '' })}
        footer={
          <>
            <Button variant="ghost" onClick={close}>
              {waiting.length === lines.length ? m.common_button_cancel() : m.common_button_close()}
            </Button>
            {waiting.length ? (
              <Button variant="primary" disabled={busy} onClick={() => void apply()}>
                {m.settings_button_import_zones_apply({ count: waiting.length })}
              </Button>
            ) : null}
          </>
        }
      >
        <div className="grid gap-3">
          <Problem error={problem} />
          {lines.length ? <DataTable dense rows={lines} columns={columns} /> : null}
        </div>
      </Modal>
    </>
  );
}
