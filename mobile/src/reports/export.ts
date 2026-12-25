// A report run as a file: the same route and body with format=csv or format=md. The server's bytes
// and attachment name are kept exactly; the system share sheet is opened only after the whole
// answer has arrived and been written.
import { Directory, File, Paths } from 'expo-file-system';
import { Share } from 'react-native';
import { ApiError, receive, refusal } from '@/api/client';
import { readFailure } from '@/api/failure';
import type { Query, RunReportBody } from '@/api/schema';

export type ExportFormat = Exclude<NonNullable<Query<'/v1/reports/run', 'post'>['format']>, 'json'>;

export interface ReportFile {
  bytes: Uint8Array;
  filename: string;
  received: number;
  total: number | null;
}

export interface ExportOptions {
  signal?: AbortSignal;
  progress?: (received: number, total: number | null) => void;
  /** Injectable only so tests can prove nothing is written or shared after a failed download. */
  save?: (bytes: Uint8Array, filename: string) => Promise<{ uri: string; remove: () => void }>;
  share?: (uri: string, filename: string, mime: string) => Promise<void>;
}

const MIME: Record<ExportFormat, string> = {
  csv: 'text/csv',
  md: 'text/markdown',
};

const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9._ -]{0,120}$/;

/** Only a plain attachment name is used; a path or an odd character falls back to the format. */
export function exportFilename(header: string | null, format: ExportFormat): string {
  if (!header) return `report.${format}`;
  const extended = /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(header)?.[1];
  const quoted = /filename\s*=\s*"([^"]+)"/i.exec(header)?.[1];
  const bare = /filename\s*=\s*([^;]+)/i.exec(header)?.[1];
  let name = extended ?? quoted ?? bare ?? '';
  if (extended) {
    try {
      name = decodeURIComponent(name);
    } catch {
      return `report.${format}`;
    }
  }
  name = name.trim();
  if (!SAFE_NAME.test(name) || name.includes('..') || name.includes('/') || name.includes('\\')) {
    return `report.${format}`;
  }
  return name;
}

const joined = (chunks: Uint8Array[], length: number): Uint8Array => {
  const all = new Uint8Array(length);
  let at = 0;
  for (const chunk of chunks) {
    all.set(chunk, at);
    at += chunk.byteLength;
  }
  return all;
};

/** Downloads the file completely, keeping the status and server wording of a refusal. */
export async function fetchExport(
  base: string,
  body: RunReportBody,
  format: ExportFormat,
  options: Pick<ExportOptions, 'signal' | 'progress'> = {},
): Promise<ReportFile> {
  return receive(
    base,
    'post',
    '/v1/reports/run',
    { query: { format }, body, signal: options.signal },
    async (answer) => {
      if (!answer.ok) throw new ApiError(answer.status, await refusal(answer));
      const filename = exportFilename(answer.headers.get('content-disposition'), format);
      const length = answer.headers.get('content-length');
      const total = length !== null && /^\d+$/.test(length) ? Number(length) : null;
      const chunks: Uint8Array[] = [];
      let received = 0;
      const write = (chunk: Uint8Array) => {
        chunks.push(chunk);
        received += chunk.byteLength;
        options.progress?.(received, total);
      };
      if (!answer.body) {
        write(new Uint8Array(await answer.arrayBuffer()));
      } else {
        const reader = answer.body.getReader();
        try {
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            if (value) write(value);
          }
        } catch (reason) {
          await reader.cancel(reason).catch(() => {});
          throw reason;
        } finally {
          reader.releaseLock();
        }
      }
      if (total !== null && received !== total) {
        throw new Error('The connection ended before the whole file arrived.');
      }
      return { bytes: joined(chunks, received), filename, received, total };
    },
    false,
  );
}

const REPORT_DIR = 'routly-reports';

export async function saveExportFile(
  bytes: Uint8Array,
  filename: string,
): Promise<{ uri: string; remove: () => void }> {
  const directory = new Directory(Paths.cache, REPORT_DIR);
  if (!directory.exists) directory.create({ intermediates: true });
  const file = new File(directory, filename);
  if (file.exists) file.delete();
  try {
    await file.write(bytes);
  } catch (reason) {
    if (file.exists) file.delete();
    throw reason;
  }
  return {
    uri: file.uri,
    remove: () => {
      if (file.exists) file.delete();
    },
  };
}

export async function shareExportFile(uri: string, filename: string, mime: string): Promise<void> {
  await Share.share({ url: uri, title: filename, message: filename });
  void mime;
}

/** Fetch, then write, then hand to the system sheet; a failure before writing leaves no file. */
export async function exportReport(
  base: string,
  body: RunReportBody,
  format: ExportFormat,
  options: ExportOptions = {},
): Promise<ReportFile> {
  const file = await fetchExport(base, body, format, options);
  const saved = await (options.save ?? saveExportFile)(file.bytes, file.filename);
  try {
    await (options.share ?? shareExportFile)(saved.uri, file.filename, MIME[format]);
  } finally {
    saved.remove();
  }
  return file;
}

/** A failed export is worded for the screen; server refusals keep their own wording. */
export const exportFailure = (reason: unknown): string => {
  if (reason instanceof ApiError) {
    if (reason.cancelled) return 'Export cancelled. Nothing was saved or shared.';
    if (reason.status === 401) return 'Your session has ended. Sign in again.';
    if (reason.status === 400 || reason.status === 403 || reason.status === 413) {
      return reason.message;
    }
    return `${readFailure(reason)} Nothing was saved or shared.`;
  }
  if (reason instanceof Error && reason.message.startsWith('The connection ended')) {
    return reason.message;
  }
  return `${readFailure(reason)} Nothing was saved or shared.`;
};
