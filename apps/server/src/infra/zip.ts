// A zip written as it streams: entries are stored, not deflated, because video does not shrink and
// the archive should cost no more CPU than copying. Sizes and CRCs follow each entry in a data
// descriptor, so nothing has to be read twice. No ZIP64: an entry or the whole archive over 4 GB is
// refused rather than written broken.
import { Readable } from 'node:stream';
import { crc32 } from 'node:zlib';
import { webStream } from './webStream.js';

export type ZipEntry = { name: string; data: AsyncIterable<Uint8Array> | Uint8Array };

const LIMIT = 0xffffffff;

/// Entry names are written as given, so a path out of the extraction folder would be written too:
/// separators are kept, empty, `.` and `..` segments and control characters are not.
export function entryName(raw: string): string {
  const parts = raw
    // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is removed
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .split(/[\\/]+/)
    .filter((part) => part !== '' && part !== '.' && part !== '..');
  return parts.join('/') || 'file';
}

/// What the archive of these entries weighs at most: the headers around each entry, the data
/// descriptor and the directory record, plus the end record.
export function zipWeight(entries: { name: string; size: number }[]): number {
  let total = 22;
  for (const { name, size } of entries) {
    const length = new TextEncoder().encode(entryName(name)).length;
    total += 30 + length + size + 16 + 46 + length;
  }
  return total;
}

/** Whether an archive of these entries fits without ZIP64. */
export const zipFits = (entries: { name: string; size: number }[]): boolean =>
  zipWeight(entries) <= LIMIT;

/// A Content-Disposition value that survives any file name: an ASCII fallback for old clients and
/// the exact name as RFC 5987 `filename*`. Null when nothing is left of the name.
export function contentDisposition(kind: 'attachment' | 'inline', fileName: string): string | null {
  const name = fileName
    // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is removed
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[\\/]/g, '_')
    .trim()
    // A lone surrogate would make encodeURIComponent throw.
    .replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '\ufffd');
  if (!name) return null;
  const ascii = name.replace(/[^\x20-\x7e]|["%\\]/g, '_');
  const exact = encodeURIComponent(name).replace(
    /['()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${exact}`;
}

function header(size: number, fill: (v: DataView) => void): Uint8Array {
  const bytes = new Uint8Array(size);
  fill(new DataView(bytes.buffer));
  return bytes;
}

/** The archive as a stream of chunks, entry by entry, then the central directory. */
export async function* zip(entries: Iterable<ZipEntry>): AsyncGenerator<Uint8Array> {
  const central: Uint8Array[] = [];
  let offset = 0;
  let count = 0;
  const now = new Date();
  const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();

  for (const entry of entries) {
    const name = new TextEncoder().encode(entryName(entry.name));
    const start = offset;
    // Bit 3: sizes and CRC come after the data. Bit 11: the name is UTF-8.
    const flags = 0x0808;
    const local = header(30 + name.length, (v) => {
      v.setUint32(0, 0x04034b50, true);
      v.setUint16(4, 20, true);
      v.setUint16(6, flags, true);
      v.setUint16(10, time, true);
      v.setUint16(12, date, true);
      v.setUint16(26, name.length, true);
    });
    local.set(name, 30);
    yield local;
    offset += local.length;

    let crc = 0;
    let size = 0;
    const chunks = entry.data instanceof Uint8Array ? [entry.data] : entry.data;
    for await (const chunk of chunks) {
      crc = crc32(chunk, crc);
      size += chunk.length;
      yield chunk;
    }
    if (size > LIMIT || offset + size > LIMIT) throw new Error('zip: over 4 GB');
    offset += size;

    const descriptor = header(16, (v) => {
      v.setUint32(0, 0x08074b50, true);
      v.setUint32(4, crc >>> 0, true);
      v.setUint32(8, size, true);
      v.setUint32(12, size, true);
    });
    yield descriptor;
    offset += descriptor.length;

    const record = header(46 + name.length, (v) => {
      v.setUint32(0, 0x02014b50, true);
      v.setUint16(4, 20, true);
      v.setUint16(6, 20, true);
      v.setUint16(8, flags, true);
      v.setUint16(12, time, true);
      v.setUint16(14, date, true);
      v.setUint32(16, crc >>> 0, true);
      v.setUint32(20, size, true);
      v.setUint32(24, size, true);
      v.setUint16(28, name.length, true);
      v.setUint32(42, start, true);
    });
    record.set(name, 46);
    central.push(record);
    count++;
  }

  const dirSize = central.reduce((n, r) => n + r.length, 0);
  for (const r of central) yield r;
  yield header(22, (v) => {
    v.setUint32(0, 0x06054b50, true);
    v.setUint16(8, count, true);
    v.setUint16(10, count, true);
    v.setUint32(12, dirSize, true);
    v.setUint32(16, offset, true);
  });
}

/** The archive as a download, streamed: a package of an hour of footage never sits in memory. */
export function zipResponse(entries: Iterable<ZipEntry>, fileName: string): Response {
  const disposition = contentDisposition('attachment', fileName);
  return new Response(webStream(Readable.from(zip(entries))), {
    headers: {
      'content-type': 'application/zip',
      ...(disposition ? { 'content-disposition': disposition } : {}),
      'cache-control': 'no-store',
    },
  });
}
