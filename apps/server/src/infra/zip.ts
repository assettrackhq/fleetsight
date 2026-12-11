// A zip written as it streams: entries are stored, not deflated, because video does not shrink and
// the archive should cost no more CPU than copying. Sizes and CRCs follow each entry in a data
// descriptor, so nothing has to be read twice. No ZIP64: an entry or the whole archive over 4 GB is
// refused rather than written broken.
import { Readable } from 'node:stream';
import { crc32 } from 'node:zlib';
import { webStream } from './webStream.js';

export type ZipEntry = { name: string; data: AsyncIterable<Uint8Array> | Uint8Array };

const LIMIT = 0xffffffff;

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
    const name = new TextEncoder().encode(entry.name);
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
  return new Response(webStream(Readable.from(zip(entries))), {
    headers: {
      'content-type': 'application/zip',
      'content-disposition': `attachment; filename="${fileName}"`,
      'cache-control': 'no-store',
    },
  });
}
