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
] as const)
  PRIVATE.addSubnet(net, bits, 'ipv4');
PRIVATE.addAddress('::', 'ipv6');
PRIVATE.addAddress('::1', 'ipv6');
for (const [net, bits] of [
  ['fc00::', 7],
  ['fe80::', 10],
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

/**
 * Every answer is checked and the connection is made to the answer that was checked, so a name
 * whose DNS changes between a check and a connect cannot lead inside. TLS still verifies the
 * certificate against the hostname.
 */
function pinned(resolve: LookupFn): LookupFn {
  return (hostname, options, callback) =>
    resolve(hostname, { ...options, all: true }, (err, answers) => {
      if (err) return callback(err);
      const all = (Array.isArray(answers) ? answers : []) as LookupAddress[];
      if (all.some((a) => privateAddress(a.address)) || !all.length) {
        const refusal: NodeJS.ErrnoException = Object.assign(new Error(REFUSED), {
          code: 'PRIVATE',
        });
        return callback(refusal);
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
        res.on('end', () => done({ status: res.statusCode ?? 0 }));
      },
    );
    req.on('error', (e: NodeJS.ErrnoException) =>
      e.code === 'PRIVATE' ? done({ refused: REFUSED }) : fail(e),
    );
    req.end(body);
  });
}
