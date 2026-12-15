// A POST to an address a person typed in, which must never reach inside this network.
import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import { request } from 'node:https';
import { BlockList, isIP } from 'node:net';

const PRIVATE = new BlockList();
for (const [net, bits] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.168.0.0', 16],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
  ['198.18.0.0', 15],
  ['192.0.0.0', 24],
] as const)
  PRIVATE.addSubnet(net, bits, 'ipv4');
// ::/96 also holds :: and ::1; the others are v4 addresses in a v6 wrapper (NAT64, 6to4).
for (const [net, bits] of [
  ['::', 96],
  ['64:ff9b::', 96],
  ['2002::', 16],
  ['fc00::', 7],
  ['fe80::', 10],
  ['fec0::', 10],
  ['ff00::', 8],
] as const)
  PRIVATE.addSubnet(net, bits, 'ipv6');

/** True for an address that is this host, this network or not routable on the internet. */
export function privateAddress(ip: string): boolean {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (mapped) return privateAddress(mapped[1] as string);
  const family = isIP(ip);
  if (!family) return false;
  return PRIVATE.check(ip, family === 4 ? 'ipv4' : 'ipv6');
}

/** What is wrong with a URL's hostname without asking DNS, or null when only DNS can tell. */
export function refusedHost(hostname: string): string | null {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (host === 'localhost' || host.endsWith('.localhost')) return 'the host is this machine';
  return privateAddress(host) ? 'the host is a private address' : null;
}

export type LookupFn = (
  hostname: string,
  options: { all?: boolean; family?: number },
  callback: (
    err: NodeJS.ErrnoException | null,
    address?: string | LookupAddress[],
    family?: number,
  ) => void,
) => void;

const REFUSED = 'the host resolves to a private address';
const NO_ANSWER = 'the host resolves to no address';

/**
 * Every answer is checked and the connection is made to the answer that was checked, so a name
 * whose DNS changes between a check and a connect cannot lead inside. TLS still verifies the
 * certificate against the hostname.
 */
export function pinned(resolve: LookupFn): LookupFn {
  return (hostname, options, callback) =>
    resolve(hostname, { ...options, all: true }, (err, answers) => {
      if (err) return callback(err);
      const all = (Array.isArray(answers) ? answers : []) as LookupAddress[];
      if (!all.length || all.some((a) => privateAddress(a.address))) {
        const why = all.length ? REFUSED : NO_ANSWER;
        return callback(Object.assign(new Error(why), { code: 'PRIVATE' }));
      }
      if (options.all) return callback(null, all);
      return callback(null, all[0]?.address, all[0]?.family);
    });
}

/** Network errors and timeouts throw; a redirect is not followed and comes back as its status. */
export function postSigned(
  url: string,
  body: string,
  headers: Record<string, string>,
  deadlineMs: number,
  resolve: LookupFn = dnsLookup as LookupFn,
): Promise<{ status: number } | { refused: string }> {
  const literal = refusedHost(new URL(url).hostname);
  // Node skips `lookup` for an IP literal, so the name check is the only one such a URL gets.
  if (literal) return Promise.resolve({ refused: literal });
  return new Promise((done, fail) => {
    const req = request(
      url,
      {
        method: 'POST',
        headers: { ...headers, 'content-length': String(Buffer.byteLength(body)) },
        signal: AbortSignal.timeout(deadlineMs),
        lookup: pinned(resolve) as never,
      },
      (res) => {
        res.resume();
        done({ status: res.statusCode ?? 0 });
      },
    );
    req.on('error', (e: NodeJS.ErrnoException) =>
      e.code === 'PRIVATE' ? done({ refused: e.message }) : fail(e),
    );
    req.end(body);
  });
}
