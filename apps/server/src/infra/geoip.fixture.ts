// Writes a small MaxMind DB file for tests: https://maxmind.github.io/MaxMind-DB/
import { mkdtempSync, writeFileSync } from 'node:fs';
import { isIPv4 } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

type Value = string | number | Value[] | { [key: string]: Value };

/// Type in the top three bits, length in the rest. An array's type is past seven, so it takes a
/// second byte. Everything a test writes is shorter than the 29 that needs a longer length.
function encode(value: Value): Buffer {
  if (typeof value === 'string') {
    return Buffer.concat([Buffer.from([(2 << 5) | value.length]), Buffer.from(value)]);
  }
  if (typeof value === 'number') {
    const bytes = Buffer.alloc(5);
    bytes[0] = (6 << 5) | 4;
    bytes.writeUInt32BE(value, 1);
    return bytes;
  }
  if (Array.isArray(value)) {
    return Buffer.concat([Buffer.from([value.length, 11 - 7]), ...value.map(encode)]);
  }
  const pairs = Object.entries(value);
  return Buffer.concat([
    Buffer.from([(7 << 5) | pairs.length]),
    ...pairs.flatMap(([key, one]) => [encode(key), encode(one)]),
  ]);
}

/// The 128 bits of an address. IPv4 sits under ::/96, and an IPv6 one is written out in full.
function bitsOf(ip: string): number[] {
  const groups = isIPv4(ip) ? ['0', '0', '0', '0', '0', '0', ...ipv4Groups(ip)] : ip.split(':');
  return groups.flatMap((group) =>
    [...Number.parseInt(group, 16).toString(2).padStart(16, '0')].map(Number),
  );
}
function ipv4Groups(ip: string): string[] {
  const [a = 0, b = 0, c = 0, d = 0] = ip.split('.').map(Number);
  return [(a * 256 + b).toString(16), (c * 256 + d).toString(16)];
}

/** The path of a new file of `type` that names a country for each address given and no other. */
export function countryFile(type: string, countries: Record<string, string>): string {
  type Node = [Node | number | null, Node | number | null];
  const root: Node = [null, null];
  const nodes: Node[] = [root];
  const data: Buffer[] = [];
  let size = 0;
  for (const [ip, code] of Object.entries(countries)) {
    const bits = bitsOf(ip);
    const last = bits.pop() as 0 | 1;
    let node = root;
    for (const bit of bits as (0 | 1)[]) {
      let next = node[bit];
      if (!Array.isArray(next)) {
        next = [null, null];
        node[bit] = next;
        nodes.push(next);
      }
      node = next;
    }
    node[last] = size;
    const record = encode({ country: { iso_code: code } });
    data.push(record);
    size += record.length;
  }

  /// A record is a node's number, the node count for "nothing here", or past it an offset into the
  /// data, which starts after a gap of sixteen bytes.
  const tree = Buffer.alloc(nodes.length * 6);
  const index = new Map(nodes.map((node, i) => [node, i]));
  nodes.forEach((node, i) => {
    node.forEach((side, s) => {
      const record = Array.isArray(side)
        ? (index.get(side) ?? 0)
        : nodes.length + (side === null ? 0 : 16 + side);
      tree.writeUIntBE(record, i * 6 + s * 3, 3);
    });
  });
  const metadata = encode({
    binary_format_major_version: 2,
    binary_format_minor_version: 0,
    build_epoch: 0,
    database_type: type,
    description: {},
    ip_version: 6,
    languages: [],
    node_count: nodes.length,
    record_size: 24,
  });
  const path = join(mkdtempSync(join(tmpdir(), 'routly-geoip-')), 'country.mmdb');
  const marker = Buffer.concat([Buffer.from([0xab, 0xcd, 0xef]), Buffer.from('MaxMind.com')]);
  writeFileSync(path, Buffer.concat([tree, Buffer.alloc(16), ...data, marker, metadata]));
  return path;
}
