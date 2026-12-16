// What every Tachograph tab shares: the upload button, a drop anywhere on the page, the export and
// the TachoSync link.
// Files go up one at a time, so one damaged or refused file is named and the rest still land.

import { type ReactNode, useRef, useState } from 'react';
import { can } from '@/access';
import { api, say } from '@/api';
import { Download, Plug, Upload } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Problem } from '@/components/ui/notice';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';
import { useMe } from '../Shell';
import { ExportDialog } from './export';
import { SyncDialog } from './sync';

export function TachoFrame({
  tools,
  onUploaded,
  children,
}: {
  /** The tab's own filters and buttons, before the shared ones. */
  tools?: ReactNode;
  onUploaded: () => void;
  children: ReactNode;
}) {
  const me = useMe();
  const mayUpload = can(me, 'tacho.upload');
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failures, setFailures] = useState<string[]>([]);
  const [exporting, setExporting] = useState(false);
  const [syncing, setSyncing] = useState(false);

  const upload = async (files: File[]) => {
    if (files.length === 0) return;
    setBusy(true);
    const failed: string[] = [];
    let kept = 0;
    for (const file of files) {
      try {
        await api.upload(`/tacho/files?name=${encodeURIComponent(file.name)}`, file);
        kept += 1;
      } catch (error) {
        failed.push(m.tacho_error_upload({ name: file.name, error: (error as Error).message }));
      }
    }
    setBusy(false);
    setFailures(failed);
    if (kept > 0) {
      say(m.tacho_receipt_uploaded({ count: kept }));
      onUploaded();
    }
  };

  const drop = mayUpload
    ? {
        onDragOver: (e: React.DragEvent) => {
          if (!e.dataTransfer.types.includes('Files')) return;
          e.preventDefault();
          setOver(true);
        },
        onDragLeave: (e: React.DragEvent) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
        },
        onDrop: (e: React.DragEvent) => {
          e.preventDefault();
          setOver(false);
          void upload([...e.dataTransfer.files]);
        },
      }
    : {};

  return (
    <div
      {...drop}
      className={cn(
        'relative grid gap-3',
        over && 'rounded-lg outline-2 outline-accent outline-dashed',
      )}
    >
      <div className="flex flex-wrap items-center gap-2">
        {tools}
        <div className="ml-auto flex items-center gap-2">
          {mayUpload ? (
            <>
              <input
                ref={input}
                type="file"
                multiple
                accept=".ddd,.DDD,.esm,.tgd,.v1b,.c1b"
                className="hidden"
                data-testid="tacho-upload"
                onChange={(e) => {
                  const files = [...(e.currentTarget.files ?? [])];
                  e.currentTarget.value = '';
                  void upload(files);
                }}
              />
              <Button
                disabled={busy}
                onClick={() => input.current?.click()}
                title={m.tacho_text_drop()}
              >
                <Upload className="size-4" /> {m.tacho_button_upload()}
              </Button>
            </>
          ) : null}
          {can(me, 'settings.write') ? (
            <Button onClick={() => setSyncing(true)}>
              <Plug className="size-4" /> {m.tacho_button_tachosync()}
            </Button>
          ) : null}
          {can(me, 'tacho.export') ? (
            <Button onClick={() => setExporting(true)}>
              <Download className="size-4" /> {m.tacho_button_export()}
            </Button>
          ) : null}
        </div>
      </div>
      {failures.map((failure) => (
        <Problem key={failure} error={failure} />
      ))}
      {children}
      {over ? (
        <div className="pointer-events-none absolute inset-0 grid place-items-center rounded-lg bg-background/70 text-title font-medium">
          {m.tacho_text_dropping()}
        </div>
      ) : null}
      {exporting ? <ExportDialog onClose={() => setExporting(false)} /> : null}
      {syncing ? <SyncDialog onClose={() => setSyncing(false)} onImported={onUploaded} /> : null}
    </div>
  );
}
