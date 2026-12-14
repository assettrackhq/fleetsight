// Just enough of a zip reader for a KMZ: the central directory names each entry and where its
// local header sits, which also covers archives written with data descriptors. Entries are stored
// or deflated; anything else, and ZIP64, is refused.

export type FileProblem =
  | 'not_xml'
  | 'not_zip'
  | 'no_kml'
  | 'zip_method'
  | 'no_polygons'
  | 'bad_ring'
  | 'bad_line';

/** Why a file could not be read, by a code the screen words, and the zone it was reading if any. */
export class ImportProblem extends Error {
  constructor(
    readonly code: FileProblem,
    readonly zone?: { name: string; n: number },
  ) {
    super(code);
  }
}

const END = 0x06054b50;
const ENTRY = 0x02014b50;
const LOCAL = 0x04034b50;
/** The end record is 22 bytes and may be followed by a comment of up to 64 KiB. */
const END_SIZE = 22;
const MAX_COMMENT = 0xffff;
const STORED = 0;
const DEFLATED = 8;
const ZIP64 = 0xffffffff;

export const isZip = (bytes: Uint8Array) => bytes[0] === 0x50 && bytes[1] === 0x4b;

async function inflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data.slice()])
    .stream()
    .pipeThrough(new DecompressionStream('deflate-raw'));
  try {
    return new Uint8Array(await new Response(stream).arrayBuffer());
  } catch {
    throw new ImportProblem('not_zip');
  }
}

/** The bytes of the first entry whose name `wanted` accepts. */
export async function firstEntry(
  bytes: Uint8Array,
  wanted: (name: string) => boolean,
): Promise<Uint8Array> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u32 = (at: number) => (at + 4 <= bytes.length ? view.getUint32(at, true) : -1);
  const u16 = (at: number) => view.getUint16(at, true);
  let end = -1;
  for (
    let at = bytes.length - END_SIZE;
    at >= Math.max(0, bytes.length - END_SIZE - MAX_COMMENT);
    at -= 1
  )
    if (u32(at) === END) {
      end = at;
      break;
    }
  if (end < 0) throw new ImportProblem('not_zip');
  const count = u16(end + 10);
  let at = u32(end + 16);
  if (at === ZIP64) throw new ImportProblem('zip_method');
  for (let i = 0; i < count; i += 1) {
    if (u32(at) !== ENTRY) throw new ImportProblem('not_zip');
    const method = u16(at + 10);
    const size = u32(at + 20);
    const nameLength = u16(at + 28);
    const local = u32(at + 42);
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
    at += 46 + nameLength + u16(at + 30) + u16(at + 32);
    if (!wanted(name)) continue;
    if (size === ZIP64 || local === ZIP64) throw new ImportProblem('zip_method');
    if (u32(local) !== LOCAL) throw new ImportProblem('not_zip');
    const start = local + 30 + u16(local + 26) + u16(local + 28);
    const data = bytes.subarray(start, start + size);
    if (method === STORED) return data;
    if (method === DEFLATED) return inflate(data);
    throw new ImportProblem('zip_method');
  }
  throw new ImportProblem('no_kml');
}
